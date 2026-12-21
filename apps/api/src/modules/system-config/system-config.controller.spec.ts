import { SystemConfigController } from './system-config.controller';
import type { SystemConfigService } from './system-config.service';
import type { PrismaService } from '../../prisma/prisma.service';

/** config.get(key, fallback) giả lập: trả giá trị đã cấu hình, thiếu thì trả fallback. */
function makeConfig(values: Record<string, unknown> = {}) {
  return {
    get: jest.fn(async (key: string, fallback?: unknown) => (key in values ? values[key] : fallback)),
  } as unknown as SystemConfigService;
}

const TIERS = [
  { id: 'MAM_XANH', name: 'Mầm Xanh', pointMultiplier: '1.00' },
  { id: 'LOC_BIEC', name: 'Lộc Biếc', pointMultiplier: '1.20' },
];

const findManyTiers = jest.fn();

function makeController(config: SystemConfigService, tiers: unknown[] = TIERS) {
  findManyTiers.mockResolvedValue(tiers);
  return new SystemConfigController(config, { membershipTier: { findMany: findManyTiers } } as unknown as PrismaService);
}

describe('SystemConfigController.publicConfig', () => {
  it('loyalty.tierMultipliers/tierNames: hệ số điểm theo id hạng đọc từ bảng hạng (cùng nguồn /loyalty/preview)', async () => {
    const ctrl = makeController(makeConfig());
    const out = await ctrl.publicConfig();
    expect(out.loyalty.tierMultipliers).toEqual({ MAM_XANH: 1, LOC_BIEC: 1.2 });
    expect(out.loyalty.tierNames).toEqual({ MAM_XANH: 'Mầm Xanh', LOC_BIEC: 'Lộc Biếc' });
    expect(findManyTiers).toHaveBeenCalledWith({ select: { id: true, name: true, pointMultiplier: true } });
  });

  it('trả freeshipThreshold từ config', async () => {
    const config = makeConfig({ 'shipping.free_threshold': 150000 });
    const out = await makeController(config).publicConfig();
    expect(out.freeshipThreshold).toBe(150000);
    expect((config as unknown as { get: jest.Mock }).get).toHaveBeenCalledWith('shipping.free_threshold', 199000);
  });

  // FE đang hardcode các con số này ở nhiều màn (tiết kiệm 12% đặt định kỳ, rút tối thiểu 50k).
  // Admin đổi config là FE hiển thị SAI SỐ TIỀN mà không ai biết (P2-5/P2-15 audit mạch lạc) →
  // đưa hết vào endpoint public để FE đọc.
  it('trả kèm tham số FE đang hardcode: % đặt định kỳ', async () => {
    const config = makeConfig({
      'subscribe.discount_pct': 0.15,
    });
    const out = await makeController(config).publicConfig();
    expect(out.subscribeDiscountPct).toBe(0.15);
    expect(out.affiliateMinWithdrawBank).toBe(50000);
  });

  // SELLER-11: CTV cần thấy số thực nhận sau thuế TNCN trước khi bấm rút; số phải là số service dùng để khấu trừ.
  it('trả mức khấu trừ thuế TNCN khi chuyển hoa hồng vào Ví (cùng khoá và mặc định với affiliate.service)', async () => {
    expect((await makeController(makeConfig()).publicConfig()).affiliatePitWithhold).toEqual({
      pct: 0.1,
      threshold: 5_000_000,
    });
    const config = makeConfig({ 'affiliate.pit_withhold_pct': 0, 'affiliate.pit_withhold_threshold': 2_000_000 });
    expect((await makeController(config).publicConfig()).affiliatePitWithhold).toEqual({
      pct: 0,
      threshold: 2_000_000,
    });
  });

  it('chưa cấu hình → trả đúng mặc định hiện hành (12%, 50k)', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.subscribeDiscountPct).toBe(0.12);
  });

  // C-054 (A1-043): luật Ví ×1,5 đã bỏ (rút hoa hồng về Ví Tubu là 1:1, affiliate.service P0 A5-07). Config công
  // khai không được đọc khoá cũ nữa — dòng DB còn seed 1,5 mà FE cũ hiển thị "×1,5" là hứa sai số tiền.
  it('affiliateWalletMultiplier luôn là 1 (Ví 1:1), không đọc khoá affiliate.tubu_wallet_multiplier còn sót trong DB', async () => {
    const config = makeConfig({ 'affiliate.tubu_wallet_multiplier': 1.8 });
    const out = await makeController(config).publicConfig();
    expect(out.affiliateWalletMultiplier).toBe(1);
    const get = (config as unknown as { get: jest.Mock }).get;
    expect(get.mock.calls.map((c) => c[0])).not.toContain('affiliate.tubu_wallet_multiplier');
  });

  // ENGAGE-20: miniapp hứa "Tiết kiệm đến 30%" trong khi mức mua chung thật là groupbuy.discount_pct (mặc định 15%);
  // BUYERMINI-16: màn đơn hàng ghi cứng "7 ngày" trong khi hạn đổi/trả đọc returns.window_days.
  it('trả mức giảm/quy mô nhóm mua chung và hạn đổi/trả theo config', async () => {
    const out = await makeController(
      makeConfig({ 'groupbuy.discount_pct': 20, 'groupbuy.target_size': 4, 'returns.window_days': 10 }),
    ).publicConfig();
    expect(out.groupBuy).toEqual({ discountPct: 20, targetSize: 4 });
    expect(out.returnWindowDays).toBe(10);
  });

  it('chưa cấu hình → mặc định mua chung 15% / 3 người, đổi/trả 7 ngày (khớp giá trị service dùng)', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.groupBuy).toEqual({ discountPct: 15, targetSize: 3 });
    expect(out.returnWindowDays).toBe(7);
  });

  it('dùng default 199000 khi config chưa set', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.freeshipThreshold).toBe(199000);
  });

  it('không còn recyclingEnabled (§11.5, §13.2): cờ thu kèm rác là waste.pickup', async () => {
    const out = await makeController(makeConfig({ 'shipping.gomdon.recycling_enabled': true })).publicConfig();
    expect(out).not.toHaveProperty('recyclingEnabled');
    expect(out).toHaveProperty('waste');
  });

  describe('shippingEta — ngày giao dự kiến (chỉ khi chủ shop đã cấu hình)', () => {
    it('chưa cấu hình → null (FE ẩn dòng "Giao dự kiến", không hứa ngày)', async () => {
      const out = await makeController(makeConfig()).publicConfig();
      expect(out.shippingEta).toBeNull();
    });

    it('2 và 4 → { minDays: 2, maxDays: 4 }', async () => {
      const out = await makeController(
        makeConfig({ 'shipping.eta_min_days': 2, 'shipping.eta_max_days': 4 }),
      ).publicConfig();
      expect(out.shippingEta).toEqual({ minDays: 2, maxDays: 4 });
    });

    it.each([
      [5, 2],
      [1.5, 3],
      [-1, 2],
      [2, 90],
      ['2', 4],
      [2, null],
    ])('giá trị sai (%p, %p) → null', async (min, max) => {
      const out = await makeController(
        makeConfig({ 'shipping.eta_min_days': min, 'shipping.eta_max_days': max }),
      ).publicConfig();
      expect(out.shippingEta).toBeNull();
    });

    it('đọc 2 khoá với fallback null (không ném NotFound khi thiếu khoá)', async () => {
      const config = makeConfig();
      await makeController(config).publicConfig();
      const get = (config as unknown as { get: jest.Mock }).get;
      expect(get).toHaveBeenCalledWith('shipping.eta_min_days', null);
      expect(get).toHaveBeenCalledWith('shipping.eta_max_days', null);
    });
  });
});

describe('SystemConfigController.publicConfig — liên hệ CSKH (C-019, Q-17)', () => {
  it('chưa cấu hình → hotline/email thật của Tubu Tree, chưa có Zalo OA', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.support).toEqual({ hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null });
  });

  it('admin sửa → trả giá trị mới; để trống hoặc sai kiểu → null để miniapp ẩn dòng', async () => {
    const out = await makeController(
      makeConfig({ 'support.hotline': ' 0900 000 000 ', 'support.email': '', 'support.zalo_oa_name': 42 }),
    ).publicConfig();
    expect(out.support).toEqual({ hotline: '0900 000 000', email: null, zaloOaName: null });
  });
});

describe('SystemConfigController.publicConfig — link kênh cộng đồng', () => {
  it('chưa cấu hình → Zalo null (ẩn nút), Facebook và TikTok lấy mặc định trong mã', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.community).toMatchObject({ zaloGroupUrl: null, facebookUrl: 'https://www.facebook.com/tubutree', tiktokUrl: 'https://www.tiktok.com/@tubutree.com' });
  });

  it('admin đặt chuỗi rỗng thì thắng mặc định: ẩn nút', async () => {
    const out = await makeController(makeConfig({ 'community.facebook_url': '', 'community.tiktok_url': '' })).publicConfig();
    expect(out.community).toMatchObject({ facebookUrl: null, tiktokUrl: null });
  });

  it('chỉ trả link https đúng tên miền; giá trị lạ lưu sót trong DB bị bỏ', async () => {
    const out = await makeController(
      makeConfig({
        'community.zalo_group_url': 'https://zalo.me/g/abc',
        'community.facebook_url': 'https://evil.com/fb',
        'community.tiktok_url': 42,
      }),
    ).publicConfig();
    expect(out.community).toMatchObject({ zaloGroupUrl: 'https://zalo.me/g/abc', facebookUrl: null, tiktokUrl: null });
  });
});

// D2-07b: khối "Quà khách mới" và các chữ có số (D5-10) đọc từ đây. Mặc định phải bằng mặc định trong mã của nơi dùng số đó.
describe('SystemConfigController.publicConfig — số cho khách mới và Điểm Xanh', () => {
  it('chưa cấu hình → đúng mặc định hiện hành: voucher chào mừng 30.000đ cho đơn từ 199.000đ, freeship đơn đầu từ 199.000đ, tích 2% tiền hàng, 1 điểm = 1đ', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.newCustomer).toEqual({
      welcomeVoucher: { amount: 30000, minOrder: 199000 },
      firstOrderFreeShip: { enabled: true, minSubtotal: 199000 },
    });
    expect(out.loyalty).toEqual({
      earnPct: 2,
      marketplaceClaimEnabled: false,
      marketplaceClaimGuestEnabled: true,
      marketplaceClaimGuestMaskedPhotoEnabled: false,
      scanFunnelEventsEnabled: false,
      marketplaceClaimMaxAgeDays: 60,
      externalPendingDays: 14,
      marketplaceEarnPct: 5,
      vndPerPoint: 50,
      vndPerPointRedeem: 1,
      maxRedeemPct: 0.2,
      pointExpireMonths: 12,
      tierMultipliers: { MAM_XANH: 1, LOC_BIEC: 1.2 },
      tierNames: { MAM_XANH: 'Mầm Xanh', LOC_BIEC: 'Lộc Biếc' },
    });
    expect(out.communityPublicPreview).toBe(true);
  });

  it('admin đổi → trả giá trị mới của đúng khoá mà cron voucher, checkout và pricing đang đọc', async () => {
    const out = await makeController(
      makeConfig({
        'voucher.welcome_amount': 25000,
        'voucher.welcome_min_order': 150000,
        'shipping.first_order_free_enabled': true,
        'shipping.first_order_free_min_subtotal': 99000,
        'loyalty.earn_pct': 4,
        'community.public_preview': true,
      }),
    ).publicConfig();
    expect(out.newCustomer).toEqual({
      welcomeVoucher: { amount: 25000, minOrder: 150000 },
      firstOrderFreeShip: { enabled: true, minSubtotal: 99000 },
    });
    expect(out.loyalty.earnPct).toBe(4);
    expect(out.loyalty.vndPerPoint).toBe(25);
    expect(out.communityPublicPreview).toBe(true);
  });

  // Chuỗi "false" là truthy: chỉ boolean true thật mới bật, để cờ gõ nhầm không hứa freeship hay mở xem trước cộng đồng.
  it.each(['true', 'false', 1, 'yes'])('cờ sai kiểu (%p) → coi là tắt', async (bad) => {
    const out = await makeController(
      makeConfig({ 'shipping.first_order_free_enabled': bad, 'community.public_preview': bad }),
    ).publicConfig();
    expect(out.newCustomer.firstOrderFreeShip.enabled).toBe(false);
    expect(out.communityPublicPreview).toBe(false);
  });
});

// D5-10: câu trả lời FAQ dự phòng ("tối đa 20% giá trị đơn", "điểm có hạn 12 tháng") đọc từ đây, cùng khoá và mặc định với getOverview.
describe('SystemConfigController.publicConfig — tích điểm đơn sàn (B6)', () => {
  it('cờ tắt và tỉ lệ 5% khi chưa cấu hình; bật thì trả đúng tỉ lệ admin đặt', async () => {
    const off = await makeController(makeConfig()).publicConfig();
    expect(off.loyalty.marketplaceClaimEnabled).toBe(false);
    expect(off.loyalty.marketplaceEarnPct).toBe(5);
    expect(off.loyalty.marketplaceClaimMaxAgeDays).toBe(60);
    const age = await makeController(makeConfig({ 'loyalty.marketplace_claim_max_age_days': 30 })).publicConfig();
    expect(age.loyalty.marketplaceClaimMaxAgeDays).toBe(30);
    const ageJunk = await makeController(makeConfig({ 'loyalty.marketplace_claim_max_age_days': 'x' })).publicConfig();
    expect(ageJunk.loyalty.marketplaceClaimMaxAgeDays).toBe(60);
    expect((await makeController(makeConfig({ 'loyalty.external_pending_days': 7 })).publicConfig()).loyalty.externalPendingDays).toBe(7);
    expect((await makeController(makeConfig({ 'loyalty.external_pending_days': '7' })).publicConfig()).loyalty.externalPendingDays).toBe(14);
    expect((await makeController(makeConfig({ 'loyalty.external_pending_days': 500 })).publicConfig()).loyalty.externalPendingDays).toBe(90);
    const on = await makeController(makeConfig({ 'loyalty.marketplace_claim_enabled': true, 'loyalty.marketplace_earn_pct': 1.5 })).publicConfig();
    expect(on.loyalty).toMatchObject({ marketplaceClaimEnabled: true, marketplaceEarnPct: 1.5 });
    const high = await makeController(makeConfig({ 'loyalty.marketplace_earn_pct': 25 })).publicConfig();
    expect(high.loyalty.marketplaceEarnPct).toBe(20);
    const junk = await makeController(makeConfig({ 'loyalty.marketplace_earn_pct': -3 })).publicConfig();
    expect(junk.loyalty.marketplaceEarnPct).toBe(5);
  });

  it('R62b A3: marketplaceClaimGuestEnabled mặc định mở, chỉ boolean false thật mới tắt', async () => {
    expect((await makeController(makeConfig({})).publicConfig()).loyalty.marketplaceClaimGuestEnabled).toBe(true);
    expect((await makeController(makeConfig({ 'loyalty.marketplace_claim_guest_enabled': false })).publicConfig()).loyalty.marketplaceClaimGuestEnabled).toBe(false);
    expect((await makeController(makeConfig({ 'loyalty.marketplace_claim_guest_enabled': 'false' })).publicConfig()).loyalty.marketplaceClaimGuestEnabled).toBe(true);
  });

  it('R66: marketplaceClaimGuestMaskedPhotoEnabled mặc định TẮT, chỉ boolean true thật mới bật và chỉ khi lối khách vãng lai mở', async () => {
    const K = 'loyalty.marketplace_claim_guest_masked_photo_enabled';
    const read = async (v: Record<string, unknown>) => (await makeController(makeConfig(v)).publicConfig()).loyalty.marketplaceClaimGuestMaskedPhotoEnabled;
    expect(await read({})).toBe(false);
    expect(await read({ [K]: true })).toBe(true);
    expect(await read({ [K]: 'true' })).toBe(false);
    expect(await read({ [K]: true, 'loyalty.marketplace_claim_guest_enabled': false })).toBe(false);
  });

  it('scanFunnelEventsEnabled mặc định TẮT, chỉ boolean true thật mới bật', async () => {
    const K = 'loyalty.scan_funnel_events_enabled';
    const read = async (v: Record<string, unknown>) => (await makeController(makeConfig(v)).publicConfig()).loyalty.scanFunnelEventsEnabled;
    expect(await read({})).toBe(false);
    expect(await read({ [K]: true })).toBe(true);
    for (const bad of ['true', 1, 'yes', null]) expect(await read({ [K]: bad })).toBe(false);
  });

  it.each(['true', 'false', 1, 'yes'])('cờ sai kiểu (%p) coi là tắt: không hứa tích điểm đơn sàn', async (bad) => {
    const out = await makeController(makeConfig({ 'loyalty.marketplace_claim_enabled': bad })).publicConfig();
    expect(out.loyalty.marketplaceClaimEnabled).toBe(false);
  });

  it.each(['1', 0, -1, null])('tỉ lệ sai (%p) rơi về 5%', async (bad) => {
    const out = await makeController(makeConfig({ 'loyalty.marketplace_earn_pct': bad })).publicConfig();
    expect(out.loyalty.marketplaceEarnPct).toBe(5);
  });

  it('tỉ lệ quá trần (99) bị kẹp về 20%, cùng quy tắc với phía cộng điểm', async () => {
    const out = await makeController(makeConfig({ 'loyalty.marketplace_earn_pct': 99 })).publicConfig();
    expect(out.loyalty.marketplaceEarnPct).toBe(20);
  });
});

describe('SystemConfigController.publicConfig — trần dùng điểm và hạn điểm (D5-10)', () => {
  it('admin đổi → trả đúng giá trị của loyalty.max_redeem_pct và loyalty.point_expire_months', async () => {
    const out = await makeController(
      makeConfig({ 'loyalty.max_redeem_pct': 0.3, 'loyalty.point_expire_months': 6 }),
    ).publicConfig();
    expect(out.loyalty).toMatchObject({ maxRedeemPct: 0.3, pointExpireMonths: 6 });
  });

  it('trần 0 là hợp lệ (tắt dùng điểm ở thanh toán), không bị thay bằng mặc định', async () => {
    const out = await makeController(makeConfig({ 'loyalty.max_redeem_pct': 0 })).publicConfig();
    expect(out.loyalty.maxRedeemPct).toBe(0);
  });

  it.each(['0.3', 1.5, -0.1, null])('trần sai (%p) → mặc định 0.2 như getOverview', async (bad) => {
    const out = await makeController(makeConfig({ 'loyalty.max_redeem_pct': bad })).publicConfig();
    expect(out.loyalty.maxRedeemPct).toBe(0.2);
  });

  it.each(['12', 0, -3, Number.NaN, null])('số tháng hạn điểm sai (%p) → 12 tháng như pointsExpiryFrom', async (bad) => {
    const out = await makeController(makeConfig({ 'loyalty.point_expire_months': bad })).publicConfig();
    expect(out.loyalty.pointExpireMonths).toBe(12);
  });
});

// D5-10: chữ trong miniapp từng viết cứng 45%, 24 giờ, "tối đa 1.000 điểm"; giờ đọc từ config công khai.
describe('SystemConfigController.publicConfig — số trong chữ đại lý và sự kiện cộng đồng (D5-10)', () => {
  it('chưa cấu hình → đúng mặc định hiện hành: chiết khấu đại lý tối đa 45%, duyệt hồ sơ 24 giờ, thưởng sự kiện tối đa 50.000 điểm', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.dealer).toEqual({ maxDiscountPct: 0.45, reviewHours: 24 });
    expect(out.community).toMatchObject({ eventRewardMaxPoints: 50_000 });
  });

  it('admin đổi → trả giá trị mới của đúng khoá mà dealer.service đang kẹp chiết khấu', async () => {
    const out = await makeController(
      makeConfig({ 'dealer.max_discount_pct': 0.4, 'dealer.review_hours': 48 }),
    ).publicConfig();
    expect(out.dealer).toEqual({ maxDiscountPct: 0.4, reviewHours: 48 });
  });

  it.each(['0.4', 0, -1, 1.5, null])('chiết khấu sai (%p) → null để miniapp bỏ con số', async (bad) => {
    const out = await makeController(makeConfig({ 'dealer.max_discount_pct': bad })).publicConfig();
    expect(out.dealer.maxDiscountPct).toBeNull();
  });

  it.each(['24', 0, -3, 1.5, null])('số giờ duyệt sai (%p) → null để miniapp bỏ cam kết giờ', async (bad) => {
    const out = await makeController(makeConfig({ 'dealer.review_hours': bad })).publicConfig();
    expect(out.dealer.reviewHours).toBeNull();
  });
});

describe('SystemConfigController.publicConfig — aiAdvisorEnabled (công tắc AI)', () => {
  const KEYS = [
    'ANTIGRAVITY_GATEWAY_URL',
    'ANTIGRAVITY_GATEWAY_KEY',
    'ANTHROPIC_API_KEY',
    'DEEPSEEK_API_KEY',
    'GEMINI_API_KEY',
    'AI_ADVISOR_ENABLED',
    'AI_ADVISOR_PROVIDER',
  ];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const flag = async () => (await makeController(makeConfig()).publicConfig()).aiAdvisorEnabled;

  it('chưa cấu hình provider nào → false (miniapp ẩn lối vào)', async () => {
    expect(await flag()).toBe(false);
  });
  it('có ANTHROPIC_API_KEY → true', async () => {
    process.env.ANTHROPIC_API_KEY = 'a';
    expect(await flag()).toBe(true);
  });
  it('chỉ có gateway URL + KEY, không chọn antigravity → false', async () => {
    process.env.ANTIGRAVITY_GATEWAY_URL = 'http://gw:8097';
    process.env.ANTIGRAVITY_GATEWAY_KEY = 'k';
    expect(await flag()).toBe(false);
  });
  it('gateway URL + KEY và AI_ADVISOR_PROVIDER=antigravity → true', async () => {
    process.env.ANTIGRAVITY_GATEWAY_URL = 'http://gw:8097';
    process.env.ANTIGRAVITY_GATEWAY_KEY = 'k';
    process.env.AI_ADVISOR_PROVIDER = 'antigravity';
    expect(await flag()).toBe(true);
  });
  it('công tắc AI_ADVISOR_ENABLED=false → false dù đủ khoá', async () => {
    process.env.ANTHROPIC_API_KEY = 'a';
    process.env.AI_ADVISOR_ENABLED = 'false';
    expect(await flag()).toBe(false);
  });
});

describe('SystemConfigController.publicConfig — waste (spec 11.5)', () => {
  it('defaults -> waste all false', async () => {
    const out = await makeController(makeConfig()).publicConfig();
    expect(out.waste).toEqual({ enabled: false, dropoff: false, mailin: false, pickup: false });
    expect(out).not.toHaveProperty('recyclingEnabled');
  });
  it('programme on -> dropoff and mailin on, pickup off by default', async () => {
    const out = await makeController(makeConfig({ 'waste.enabled': true })).publicConfig();
    expect(out.waste).toEqual({ enabled: true, dropoff: true, mailin: true, pickup: false });
  });
  it('a failing waste read -> waste all false, the rest of the endpoint intact', async () => {
    const config = {
      get: jest.fn(async (key: string, fb?: unknown) => {
        if (key.startsWith('waste.')) throw new Error('db');
        return fb;
      }),
    } as unknown as SystemConfigService;
    const out = await makeController(config).publicConfig();
    expect(out.waste).toEqual({ enabled: false, dropoff: false, mailin: false, pickup: false });
    expect(out.freeshipThreshold).toBe(199000);
  });
});

describe('SystemConfigController.time (GET /config/time)', () => {
  afterEach(() => jest.useRealTimers());

  it('trả giờ máy chủ lúc xử lý request, để app bù đồng hồ điện thoại lệch khi đếm ngược giờ chốt', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T13:59:30.000Z'));
    expect(makeController(makeConfig()).time()).toEqual({ serverNow: '2026-12-21T13:59:30.000Z' });
  });

  it('không cache ở trình duyệt hay CDN: mốc cũ từ cache làm lệch đúng bằng tuổi bản cache', () => {
    const handler = SystemConfigController.prototype.time;
    const headers = Reflect.getMetadata('__headers__', handler) as { name: string; value: string }[];
    expect(headers).toEqual([{ name: 'Cache-Control', value: 'no-store' }]);
    expect(Reflect.getMetadata('public-cache-policy', handler)).toBeUndefined();
  });
});
