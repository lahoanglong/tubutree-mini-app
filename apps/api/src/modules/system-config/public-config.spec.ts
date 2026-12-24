import { buildPublicConfig } from './public-config';
import { DEFAULT_CHAT_HOURS } from '../support-chat/support-chat.config';

const build = (stored: Record<string, unknown>) =>
  buildPublicConfig({ get: jest.fn(async (key: string, fallback?: unknown) => (key in stored ? stored[key] : fallback)) } as never);

describe('buildPublicConfig — chat', () => {
  it('mặc định: tắt, giờ mặc định', async () => {
    const cfg = await build({});
    expect(cfg.chat).toEqual({ enabled: false, hours: DEFAULT_CHAT_HOURS });
  });

  it('metaPixelId: mặc định là pixel Tubu Tree Web; xoá trắng là tắt; chỉ ID đúng khuôn mới ra công khai', async () => {
    expect((await build({})).metaPixelId).toBe('1689967375869335');
    expect((await build({ 'storefront.meta_pixel_id': '' })).metaPixelId).toBe('');
    expect((await build({ 'storefront.meta_pixel_id': '123456789012345' })).metaPixelId).toBe('123456789012345');
    expect((await build({ 'storefront.meta_pixel_id': 'abc' })).metaPixelId).toBe('');
  });
  it('chỉ boolean true thật mới bật', async () => {
    expect((await build({ 'chat.enabled': true })).chat.enabled).toBe(true);
    expect((await build({ 'chat.enabled': 'true' })).chat.enabled).toBe(false);
    expect((await build({ 'chat.enabled': 1 })).chat.enabled).toBe(false);
  });

  it('giờ hợp lệ được giữ, giờ hỏng rơi về mặc định', async () => {
    expect((await build({ 'chat.hours': { start: '09:00', end: '18:30' } })).chat.hours).toEqual({ start: '09:00', end: '18:30' });
    expect((await build({ 'chat.hours': { start: '25:00', end: '18:30' } })).chat.hours).toEqual(DEFAULT_CHAT_HOURS);
    expect((await build({ 'chat.hours': 'sáng' })).chat.hours).toEqual(DEFAULT_CHAT_HOURS);
  });

  it('giờ hợp lệ có khoá thừa thì chỉ trả start và end', async () => {
    const cfg = await build({ 'chat.hours': { start: '09:00', end: '18:00', note: 'internal' } });
    expect(cfg.chat.hours).toEqual({ start: '09:00', end: '18:00' });
  });

  it('không lộ mã nhóm Zalo và lời nhắn ngoài giờ', async () => {
    const cfg = await build({ 'chat.enabled': true, 'chat.zalo_group_id': 'g1', 'chat.off_hours_text': 'x' });
    expect(Object.keys(cfg.chat).sort()).toEqual(['enabled', 'hours']);
    expect(Object.keys(cfg.chat.hours).sort()).toEqual(['end', 'start']);
  });
});

describe('buildPublicConfig — shippingFlatFee (phí giao cố định dưới ngưỡng freeship)', () => {
  it('mặc định 19.000đ khi chưa cấu hình, cùng mặc định với PricingService', async () => {
    expect((await build({})).shippingFlatFee).toBe(19000);
  });

  it('số đã cấu hình được trả nguyên văn, kể cả 0 (mọi đơn miễn phí giao)', async () => {
    expect((await build({ 'shipping.flat_fee_below_threshold': 25000 })).shippingFlatFee).toBe(25000);
    expect((await build({ 'shipping.flat_fee_below_threshold': 0 })).shippingFlatFee).toBe(0);
  });

  it('giá trị hỏng (chuỗi, âm, NaN, null) thì về mặc định, không ra con số vô lý cho JSON-LD', async () => {
    for (const bad of ['19000', -1, Number.NaN, null, Infinity]) {
      expect((await build({ 'shipping.flat_fee_below_threshold': bad })).shippingFlatFee).toBe(19000);
    }
  });
});

describe('buildPublicConfig — catalogLaunchDate (mốc ngày mở bán)', () => {
  it('mặc định null: client giữ luật 30 ngày', async () => {
    expect((await build({})).catalogLaunchDate).toBeNull();
    expect((await build({ 'catalog.launch_date': '' })).catalogLaunchDate).toBeNull();
  });

  it('ngày hợp lệ được trả nguyên văn; giá trị hỏng thành null', async () => {
    expect((await build({ 'catalog.launch_date': '2026-11-01' })).catalogLaunchDate).toBe('2026-11-01');
    for (const bad of ['2026-02-30', 'mai', 20261101, null]) expect((await build({ 'catalog.launch_date': bad })).catalogLaunchDate).toBeNull();
  });
});

describe('buildPublicConfig — đơn vị vận hành', () => {
  it('mặc định: mọi trường null', async () => {
    expect((await build({})).company).toEqual({ legalName: null, taxCode: null, address: null, bctNoticeUrl: null, bctNoticeLabel: null, bctBadgeImageUrl: null, representative: null, registrationNumber: null, registrationDate: null, registrationPlace: null });
  });

  it('trường chỉ có ký tự vô hình là null để chân trang ẩn dòng; ký tự vô hình ở hai đầu chữ thật bị cắt', async () => {
    const cfg = await build({ 'company.legal_name': '\u200b\ufeff\u2060', 'company.tax_code': '\u200b0312345678\ufeff', 'company.address': ' \u200b ' });
    expect(cfg.company).toEqual({ legalName: null, taxCode: '0312345678', address: null, bctNoticeUrl: null, bctNoticeLabel: null, bctBadgeImageUrl: null, representative: null, registrationNumber: null, registrationDate: null, registrationPlace: null });
  });

  it('trả tên, MST, địa chỉ đã cắt khoảng trắng; trường rỗng hoặc sai kiểu là null', async () => {
    const cfg = await build({ 'company.legal_name': ' Công ty A ', 'company.tax_code': '0312345678', 'company.address': '   ', 'company.bct_notice_url': 5 });
    expect(cfg.company).toEqual({ legalName: 'Công ty A', taxCode: '0312345678', address: null, bctNoticeUrl: null, bctNoticeLabel: null, bctBadgeImageUrl: null, representative: null, registrationNumber: null, registrationDate: null, registrationPlace: null });
  });

  it('người đại diện và ĐKDN: trả đã chuẩn hoá; ngày dd/mm/yyyy từ nhiều dạng; ngày vô lý, số lạ, chuỗi quá dài hoặc sai kiểu là null', async () => {
    const ok = await build({
      'company.representative': ' Nguyễn Văn A ',
      'company.business_registration_number': ' 0319585995 ',
      'company.business_registration_date': '2020-03-02',
      'company.business_registration_place': 'Sở Tài chính Thành phố Hồ Chí Minh',
    });
    expect(ok.company).toMatchObject({
      representative: 'Nguyễn Văn A',
      registrationNumber: '0319585995',
      registrationDate: '02/03/2020',
      registrationPlace: 'Sở Tài chính Thành phố Hồ Chí Minh',
    });
    expect((await build({ 'company.business_registration_date': '2/3/2020' })).company.registrationDate).toBe('02/03/2020');
    for (const bad of ['31/02/2020', '2099-01-01', '01/01/1980', 'mai', 20200302, null]) {
      expect((await build({ 'company.business_registration_date': bad })).company.registrationDate).toBeNull();
    }
    for (const bad of ['<script>', 'a'.repeat(41), 5, null]) {
      expect((await build({ 'company.business_registration_number': bad })).company.registrationNumber).toBeNull();
    }
    expect((await build({ 'company.representative': 'x'.repeat(201) })).company.representative).toBeNull();
    expect((await build({ 'company.business_registration_place': '\u200b' })).company.registrationPlace).toBeNull();
  });

  it('link Bộ Công Thương chỉ nhận https (không đưa javascript: hoặc http cho khách)', async () => {
    expect((await build({ 'company.bct_notice_url': 'https://online.gov.vn/x' })).company.bctNoticeUrl).toBe('https://online.gov.vn/x');
    expect((await build({ 'company.bct_notice_url': 'javascript:alert(1)' })).company.bctNoticeUrl).toBeNull();
    expect((await build({ 'company.bct_notice_url': 'http://online.gov.vn/x' })).company.bctNoticeUrl).toBeNull();
  });

  it('huy hiệu Bộ Công Thương chỉ bật với link online.gov.vn hoặc *.gov.vn: rỗng, trang lạ, giả hậu tố, có @, cổng lạ đều null', async () => {
    expect((await build({ 'company.bct_notice_url': 'https://www.online.gov.vn/Home/WebDetails/1' })).company.bctNoticeUrl).toBe('https://www.online.gov.vn/Home/WebDetails/1');
    expect((await build({ 'company.bct_notice_url': 'https://tmdt.gov.vn/x' })).company.bctNoticeUrl).toBe('https://tmdt.gov.vn/x');
    for (const bad of ['', 'https://example.com/online.gov.vn', 'https://online.gov.vn.evil.com/x', 'https://evilgov.vn/x', 'https://online.gov.vn@evil.com/x', 'https://online.gov.vn:8443/x']) {
      expect((await build({ 'company.bct_notice_url': bad })).company.bctNoticeUrl).toBeNull();
    }
  });
});

describe('buildPublicConfig — hệ số hạng', () => {
  const cfg = { get: jest.fn(async (_k: string, fallback?: unknown) => fallback) } as never;
  const rows = [
    { id: 't1', name: 'Mầm Xanh', pointMultiplier: '1.00' },
    { id: 't2', name: 'Lộc Biếc', pointMultiplier: { toString: () => '1.20' } },
    { id: 'bad', name: 'Hỏng', pointMultiplier: 'abc' },
    { id: 'zero', name: 'Không', pointMultiplier: 0 },
  ];

  it('trả hệ số và tên theo id hạng, bỏ hệ số hỏng', async () => {
    const r = await buildPublicConfig(cfg, async () => rows);
    expect(r.loyalty.tierMultipliers).toEqual({ t1: 1, t2: 1.2 });
    expect(r.loyalty.tierNames).toEqual({ t1: 'Mầm Xanh', t2: 'Lộc Biếc' });
  });

  it('không có bộ đọc hoặc đọc lỗi thì bảng rỗng, phần còn lại của config vẫn trả', async () => {
    expect((await buildPublicConfig(cfg)).loyalty.tierMultipliers).toEqual({});
    const r = await buildPublicConfig(cfg, async () => { throw new Error('db'); });
    expect(r.loyalty.tierMultipliers).toEqual({});
    expect(r.loyalty.earnPct).toBeGreaterThan(0);
  });
});

describe('buildPublicConfig — referralShareCardEnabled (trang đích link mời)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).referralShareCardEnabled).toBe(false);
    expect((await build({ 'referral.share_card_enabled': true })).referralShareCardEnabled).toBe(true);
    expect((await build({ 'referral.share_card_enabled': 'true' })).referralShareCardEnabled).toBe(false);
    expect((await build({ 'referral.share_card_enabled': 1 })).referralShareCardEnabled).toBe(false);
  });
});

describe('buildPublicConfig — webNavUnifiedBackEnabled (một nút lùi ở màn con)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).webNavUnifiedBackEnabled).toBe(false);
    expect((await build({ 'web.nav_unified_back_enabled': true })).webNavUnifiedBackEnabled).toBe(true);
    expect((await build({ 'web.nav_unified_back_enabled': 'true' })).webNavUnifiedBackEnabled).toBe(false);
    expect((await build({ 'web.nav_unified_back_enabled': 1 })).webNavUnifiedBackEnabled).toBe(false);
  });
});

describe('buildPublicConfig — returnPackagingNudgeEnabled (gợi ý gửi lại bao bì)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).returnPackagingNudgeEnabled).toBe(false);
    expect((await build({ 'checkout.return_packaging_nudge_enabled': true })).returnPackagingNudgeEnabled).toBe(true);
    expect((await build({ 'checkout.return_packaging_nudge_enabled': 'true' })).returnPackagingNudgeEnabled).toBe(false);
    expect((await build({ 'checkout.return_packaging_nudge_enabled': 1 })).returnPackagingNudgeEnabled).toBe(false);
  });
});

describe('buildPublicConfig — reviewImageShrinkEnabled (Mini nén ảnh đánh giá dự phòng, W294)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).reviewImageShrinkEnabled).toBe(false);
    expect((await build({ 'reviews.image_shrink_enabled': true })).reviewImageShrinkEnabled).toBe(true);
    expect((await build({ 'reviews.image_shrink_enabled': 'true' })).reviewImageShrinkEnabled).toBe(false);
    expect((await build({ 'reviews.image_shrink_enabled': 1 })).reviewImageShrinkEnabled).toBe(false);
  });
});

describe('buildPublicConfig — freeshipBoosterEnabled (dải "Thêm 1 món nhỏ" ở giỏ)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).freeshipBoosterEnabled).toBe(false);
    expect((await build({ 'commerce.freeship_booster_enabled': true })).freeshipBoosterEnabled).toBe(true);
    expect((await build({ 'commerce.freeship_booster_enabled': 'true' })).freeshipBoosterEnabled).toBe(false);
    expect((await build({ 'commerce.freeship_booster_enabled': 1 })).freeshipBoosterEnabled).toBe(false);
  });
});

describe('buildPublicConfig — greenStarterQuizEnabled', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).greenStarterQuizEnabled).toBe(false);
    expect((await build({ 'catalog.green_starter_quiz_enabled': true })).greenStarterQuizEnabled).toBe(true);
    for (const v of ['true', 1, null]) expect((await build({ 'catalog.green_starter_quiz_enabled': v })).greenStarterQuizEnabled).toBe(false);
  });
});

describe('buildPublicConfig — thẻ "Đổi xanh"', () => {
  it('cờ catalog.pdp_eco_swap_enabled không ra cấu hình công khai: API tự gửi ProductDetail.ecoSwap khi cờ bật', async () => {
    expect(await build({ 'catalog.pdp_eco_swap_enabled': true })).not.toHaveProperty('pdpEcoSwapEnabled');
  });
});

describe('buildPublicConfig — ecoHomeQuizEnabled', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).ecoHomeQuizEnabled).toBe(false);
    expect((await build({ 'catalog.eco_home_quiz_enabled': true })).ecoHomeQuizEnabled).toBe(true);
    for (const v of ['true', 1, null]) expect((await build({ 'catalog.eco_home_quiz_enabled': v })).ecoHomeQuizEnabled).toBe(false);
  });
});

describe('buildPublicConfig — pdpNatureCompareEnabled', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).pdpNatureCompareEnabled).toBe(false);
    expect((await build({ 'catalog.pdp_nature_compare_enabled': true })).pdpNatureCompareEnabled).toBe(true);
    for (const v of ['true', 1, null]) expect((await build({ 'catalog.pdp_nature_compare_enabled': v })).pdpNatureCompareEnabled).toBe(false);
  });
});

describe('buildPublicConfig — unitPriceEnabled, pdpEtaEnabled (trang chi tiết, tubu-w4-02)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    const off = await build({});
    expect(off.unitPriceEnabled).toBe(false);
    expect(off.pdpEtaEnabled).toBe(false);
    expect((await build({ 'catalog.unit_price_enabled': true })).unitPriceEnabled).toBe(true);
    expect((await build({ 'catalog.unit_price_enabled': 'true' })).unitPriceEnabled).toBe(false);
    expect((await build({ 'shipping.pdp_eta_enabled': true })).pdpEtaEnabled).toBe(true);
    expect((await build({ 'shipping.pdp_eta_enabled': 1 })).pdpEtaEnabled).toBe(false);
  });

  it('bật hai cờ không đổi các mốc kinh tế đã chốt (ngưỡng miễn phí giao, trần dùng điểm)', async () => {
    const cfg = { 'shipping.free_threshold': 199_000, 'loyalty.max_redeem_pct': 0.2 };
    const off = await build(cfg);
    const on = await build({ ...cfg, 'catalog.unit_price_enabled': true, 'shipping.pdp_eta_enabled': true });
    expect(on.freeshipThreshold).toBe(199_000);
    expect(on.loyalty.maxRedeemPct).toBe(0.2);
    const { unitPriceEnabled: _u, pdpEtaEnabled: _p, ...restOn } = on;
    const { unitPriceEnabled: _u2, pdpEtaEnabled: _p2, ...restOff } = off;
    expect(restOn).toEqual(restOff);
  });
});

describe('buildPublicConfig — perfRum (đo tốc độ trên máy khách)', () => {
  it('mặc định tắt với tỉ lệ 100; chỉ boolean true thật mới bật; tỉ lệ ngoài 0–100 hay sai kiểu là 0', async () => {
    expect((await build({})).perfRum).toEqual({ enabled: false, samplePct: 100 });
    expect((await build({ 'perf.rum_enabled': true, 'perf.rum_sample_pct': 25 })).perfRum).toEqual({ enabled: true, samplePct: 25 });
    expect((await build({ 'perf.rum_enabled': 'true' })).perfRum.enabled).toBe(false);
    for (const bad of [-1, 101, '50', Number.NaN, null]) {
      expect((await build({ 'perf.rum_sample_pct': bad })).perfRum.samplePct).toBe(0);
    }
  });

  it('bật cờ không đổi một giá trị nào khác: freeship, voucher chào mừng, điểm, trần đổi điểm giữ nguyên', async () => {
    const { perfRum: off, ...rest } = await build({});
    const { perfRum: on, ...restOn } = await build({ 'perf.rum_enabled': true, 'perf.rum_sample_pct': 100 });
    expect(off.enabled).toBe(false);
    expect(on.enabled).toBe(true);
    expect(restOn).toEqual(rest);
    expect(restOn).toEqual(
      expect.objectContaining({
        freeshipThreshold: 199000,
        loyalty: expect.objectContaining({ maxRedeemPct: expect.any(Number) }),
      }),
    );
    expect((restOn as { loyalty: { maxRedeemPct: number } }).loyalty.maxRedeemPct).toBeLessThanOrEqual(0.2);
  });
});

describe('buildPublicConfig — lịch kho của ngày nhận dự kiến (tubu-w6-02)', () => {
  it('chưa có dòng: lịch chuẩn; có dòng: theo dòng, trường hỏng về mặc định', async () => {
    expect((await build({})).deliverySchedule).toEqual({ cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], holidays: [], hcmDays: [1, 2], provinceDays: [2, 4] });
    const cfg = await build({ 'shipping.warehouse_schedule': { cutoff: '14:00', workDays: [1, 2, 3, 4, 5], holidays: ['2026-12-25'], hcmDays: [1, 1], provinceDays: 'x' } });
    expect(cfg.deliverySchedule).toEqual({ cutoff: '14:00', workDays: [1, 2, 3, 4, 5], holidays: ['2026-12-25'], hcmDays: [1, 1], provinceDays: [2, 4] });
    expect(cfg.pdpEtaEnabled).toBe(false);
  });
});

describe('buildPublicConfig — đăng nhập web không cần Zalo (Email, Google)', () => {
  const KEYS = [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_SECURE',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'TURNSTILE_ENABLED',
    'TURNSTILE_SITE_KEY',
    'TURNSTILE_SECRET_KEY',
    'EMAIL_OTP_PROVIDER',
    'RESEND_API_KEY',
    'EMAIL_OTP_FROM',
    'PHONE_OTP_ENABLED',
    'PHONE_OTP_SENDER',
    'PHONE_OTP_CHANNEL',
    'PHONE_OTP_ZNS_TEMPLATE_ID',
    'NODE_ENV',
  ] as const;
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('chưa có khoá Google/SMTP → cả hai false (web ẩn nút Google, ẩn form Email)', async () => {
    const cfg = await build({});
    expect(cfg.googleLoginConfigured).toBe(false);
    expect(cfg.emailLoginConfigured).toBe(false);
  });

  it('chỉ một khoá Google → vẫn false; đủ hai khoá → true; không lộ giá trị khoá', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com';
    expect((await build({})).googleLoginConfigured).toBe(false);
    process.env.GOOGLE_CLIENT_SECRET = 'gsecret-should-not-leak';
    const cfg = await build({});
    expect(cfg.googleLoginConfigured).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain('gsecret-should-not-leak');
    expect(JSON.stringify(cfg)).not.toContain('cid.apps.googleusercontent.com');
  });

  it('phoneLoginConfigured: mặc định false; bật cờ nhưng chỉ có ZNS nháp → false; cờ + nhà gửi giả (không production) → true; production không bao giờ nhận gửi giả', async () => {
    expect((await build({})).phoneLoginConfigured).toBe(false);
    process.env.PHONE_OTP_ENABLED = 'true';
    expect((await build({})).phoneLoginConfigured).toBe(false);
    process.env.PHONE_OTP_SENDER = 'fake';
    process.env.NODE_ENV = 'test';
    expect((await build({})).phoneLoginConfigured).toBe(true);
    process.env.NODE_ENV = 'production';
    expect((await build({})).phoneLoginConfigured).toBe(false);
    process.env.NODE_ENV = 'test';
    delete process.env.PHONE_OTP_ENABLED;
    expect((await build({})).phoneLoginConfigured).toBe(false);
  });

  it('SMTP Gmail đủ (như PROD) → emailLoginConfigured true, không lộ mật khẩu', async () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'shop@gmail.com', SMTP_PASS: 'app-pass-should-not-leak' });
    const cfg = await build({});
    expect(cfg.emailLoginConfigured).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain('app-pass-should-not-leak');
  });

  it('chỉ Resend (chưa SMTP) → emailLoginConfigured true, không lộ khoá Resend', async () => {
    Object.assign(process.env, { EMAIL_OTP_PROVIDER: 'resend', RESEND_API_KEY: 're_should_not_leak', EMAIL_OTP_FROM: 'Tubu Tree <ma@mail.tubutree.com>' });
    const cfg = await build({});
    expect(cfg.emailLoginConfigured).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain('re_should_not_leak');
  });

  it('Turnstile: null khi tắt hay thiếu khoá; bật đủ thì trả khoá công khai, không bao giờ lộ khoá bí mật', async () => {
    expect((await build({})).turnstileSiteKey).toBeNull();
    Object.assign(process.env, { TURNSTILE_SITE_KEY: '0x4AAAAAAAsite', TURNSTILE_SECRET_KEY: '0x4AAAAAAAsecret-should-not-leak' });
    expect((await build({})).turnstileSiteKey).toBeNull();
    process.env.TURNSTILE_ENABLED = 'true';
    const cfg = await build({});
    expect(cfg.turnstileSiteKey).toBe('0x4AAAAAAAsite');
    expect(JSON.stringify(cfg)).not.toContain('should-not-leak');
    delete process.env.TURNSTILE_SECRET_KEY;
    expect((await build({})).turnstileSiteKey).toBeNull();
  });
});

describe('buildPublicConfig — giao diện theo mùa (tubu-w57-01, theme.seasonal)', () => {
  it('chưa có dòng: "none" (Trang chủ không tải chunk mùa lễ nào); "christmas" và "tet" trả nguyên', async () => {
    expect((await build({})).seasonalTheme).toBe('none');
    expect((await build({ 'theme.seasonal': 'christmas' })).seasonalTheme).toBe('christmas');
    expect((await build({ 'theme.seasonal': 'tet' })).seasonalTheme).toBe('tet');
  });

  it('giá trị lạ hay sai kiểu về "none", không lộ chuỗi admin gõ nhầm', async () => {
    expect((await build({ 'theme.seasonal': 'Christmas' })).seasonalTheme).toBe('none');
    expect((await build({ 'theme.seasonal': true })).seasonalTheme).toBe('none');
    expect((await build({ 'theme.seasonal': { v: 'christmas' } })).seasonalTheme).toBe('none');
  });

  it('bật mùa không đổi số nào khác: freeship, điểm, trần đổi điểm giữ nguyên', async () => {
    const { seasonalTheme: on, ...restOn } = await build({ 'theme.seasonal': 'christmas' });
    const { seasonalTheme: off, ...restOff } = await build({});
    expect([on, off]).toEqual(['christmas', 'none']);
    expect(restOn).toEqual(restOff);
  });
});

describe('buildPublicConfig — zaloLinkPublic (tubu-w80-01, auth.zalo_link_public)', () => {
  it('chưa có dòng: false (Zalo chưa duyệt đăng nhập web, Nhiệm vụ tuần không trỏ tới "Xác minh bằng Zalo"); chỉ boolean true thật mới bật', async () => {
    expect((await build({})).zaloLinkPublic).toBe(false);
    expect((await build({ 'auth.zalo_link_public': true })).zaloLinkPublic).toBe(true);
    expect((await build({ 'auth.zalo_link_public': 'true' })).zaloLinkPublic).toBe(false);
    expect((await build({ 'auth.zalo_link_public': 1 })).zaloLinkPublic).toBe(false);
  });

  it('danh sách tester (w81-03, auth.zalo_link_tester_ids) không lộ ra cấu hình công khai và không bật cờ cho mọi người', async () => {
    const cfg = await build({ 'auth.zalo_link_tester_ids': ['cmh8x2k9p0001qz7l3v5a1b2c'] });
    expect(cfg.zaloLinkPublic).toBe(false);
    expect(JSON.stringify(cfg)).not.toContain('cmh8x2k9p0001qz7l3v5a1b2c');
  });
});

describe('buildPublicConfig — loginZaloFirst (tubu-w299, auth.login_zalo_first)', () => {
  it('chưa có dòng: false (Zalo chưa duyệt đăng nhập web, Email vẫn là nút chính); chỉ boolean true thật mới bật', async () => {
    expect((await build({})).loginZaloFirst).toBe(false);
    expect((await build({ 'auth.login_zalo_first': true })).loginZaloFirst).toBe(true);
    expect((await build({ 'auth.login_zalo_first': false })).loginZaloFirst).toBe(false);
    expect((await build({ 'auth.login_zalo_first': 'true' })).loginZaloFirst).toBe(false);
    expect((await build({ 'auth.login_zalo_first': 1 })).loginZaloFirst).toBe(false);
  });
});

describe('buildPublicConfig — huy hiệu Bộ Công Thương (nhãn và ảnh)', () => {
  const CONFIRM = 'https://online.gov.vn/Home/WebDetails/123';
  const IMG = 'https://online.gov.vn/Content/logo-bct.png';
  const on = { 'legal.bct_badge_image_enabled': true, 'company.bct_notice_url': CONFIRM, 'company.bct_badge_image_url': IMG };

  it('mặc định: không nhãn, không ảnh', async () => {
    const c = (await build({})).company;
    expect(c.bctNoticeLabel).toBeNull();
    expect(c.bctBadgeImageUrl).toBeNull();
  });

  it('nhãn do chủ điền được trả đã cắt khoảng trắng; trống, nhiều dòng hoặc quá 80 ký tự thì null', async () => {
    expect((await build({ 'company.bct_notice_label': ' Đã thông báo website thương mại điện tử ' })).company.bctNoticeLabel).toBe('Đã thông báo website thương mại điện tử');
    for (const bad of ['', '  ', 'a\nb', 'a'.repeat(81), 5, null]) expect((await build({ 'company.bct_notice_label': bad })).company.bctNoticeLabel).toBeNull();
  });

  it('cờ bật + link xác nhận + ảnh hợp lệ thì có ảnh', async () => {
    expect((await build(on)).company.bctBadgeImageUrl).toBe(IMG);
    expect((await build({ ...on, 'company.bct_badge_image_url': '/brand/bct.png' })).company.bctBadgeImageUrl).toBe('/brand/bct.png');
  });

  it('cờ tắt, thiếu hoặc không đúng boolean thì không ảnh dù có đủ link và ảnh', async () => {
    for (const flag of [false, undefined, 'true', 1, null]) {
      expect((await build({ ...on, 'legal.bct_badge_image_enabled': flag })).company.bctBadgeImageUrl).toBeNull();
    }
  });

  it('link không phải link xác nhận (theo dõi hồ sơ, tra cứu, trang *.gov.vn khác) thì không ảnh', async () => {
    for (const url of ['https://online.gov.vn/Home/AppDetail/9', 'https://online.gov.vn/HoSo/TraCuu?id=5', 'https://tmdt.gov.vn/x', 'https://online.gov.vn/Home/WebDetails/123?x=1', '']) {
      expect((await build({ ...on, 'company.bct_notice_url': url })).company.bctBadgeImageUrl).toBeNull();
    }
  });

  it('ảnh sai nguồn (http, tên miền lạ, //, có ..) thì null', async () => {
    for (const img of ['http://online.gov.vn/x.png', 'https://evil.com/x.png', '//evil.com/x.png', '/a/../b.png', 'javascript:alert(1)', '']) {
      expect((await build({ ...on, 'company.bct_badge_image_url': img })).company.bctBadgeImageUrl).toBeNull();
    }
  });
});

describe('buildPublicConfig — seoHideGenuineClaim (TB-39, seo.hide_genuine_claim)', () => {
  it('mặc định tắt; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).seoHideGenuineClaim).toBe(false);
    expect((await build({ 'seo.hide_genuine_claim': true })).seoHideGenuineClaim).toBe(true);
    expect((await build({ 'seo.hide_genuine_claim': 'true' })).seoHideGenuineClaim).toBe(false);
    expect((await build({ 'seo.hide_genuine_claim': 1 })).seoHideGenuineClaim).toBe(false);
  });
});

describe('buildPublicConfig — storyV2Enabled (TB-73)', () => {
  it('tắt hay thiếu: không có khoá nào trong cấu hình công khai (payload y như cũ)', async () => {
    expect('storyV2Enabled' in (await build({}))).toBe(false);
    expect('storyV2Enabled' in (await build({ 'product_story.v2_enabled': false }))).toBe(false);
    expect('storyV2Enabled' in (await build({ 'product_story.v2_enabled': 'true' }))).toBe(false);
    expect('storyV2Enabled' in (await build({ 'product_story.v2_enabled': 1 }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'product_story.v2_enabled': true })).storyV2Enabled).toBe(true);
  });
});

describe('buildPublicConfig — zoneCards (TB-83)', () => {
  const ON = { 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_food', gifts: 'sf_gifts' } };
  const slugs = (m: Record<string, string>) => jest.fn(async (ids: string[]) => new Map(Object.entries(m).filter(([id]) => ids.includes(id))));
  const withZones = (stored: Record<string, unknown>, loader: ReturnType<typeof slugs>) =>
    buildPublicConfig({ get: jest.fn(async (key: string, fallback?: unknown) => (key in stored ? stored[key] : fallback)) } as never, undefined, undefined, loader);

  it('cờ tắt hoặc cấu hình rỗng: không có khoá zoneCards, không đọc gian hàng, phần còn lại y như khi không truyền loader', async () => {
    const baseline = await build({});
    expect(baseline).not.toHaveProperty('zoneCards');
    for (const stored of [{}, { 'zones.enabled': false, 'catalog.zone_storefronts': { food: 'sf_food' } }, { 'zones.enabled': 'true', 'catalog.zone_storefronts': { food: 'sf_food' } }, { 'zones.enabled': true }, { 'zones.enabled': true, 'catalog.zone_storefronts': {} }]) {
      const loader = slugs({ sf_food: 'an-ngon' });
      const cfg = await withZones(stored, loader);
      expect(cfg).not.toHaveProperty('zoneCards');
      expect(loader).not.toHaveBeenCalled();
    }
  });

  it('cờ bật: một thẻ cho mỗi khu có gian hàng mở được; khu thiếu slug không có thẻ', async () => {
    const cfg = await withZones(ON, slugs({ sf_food: 'an-ngon', sf_gifts: 'qua-tang' }));
    expect(cfg.zoneCards).toEqual([{ key: 'food', slug: 'an-ngon' }, { key: 'gifts', slug: 'qua-tang' }]);
    const partial = await withZones(ON, slugs({ sf_gifts: 'qua-tang' }));
    expect(partial.zoneCards).toEqual([{ key: 'gifts', slug: 'qua-tang' }]);
  });

  it('không gian hàng nào mở được: không có khoá zoneCards; danh sách nhiều mã lấy mã đầu tiên có slug', async () => {
    expect(await withZones(ON, slugs({}))).not.toHaveProperty('zoneCards');
    const cfg = await withZones({ 'zones.enabled': true, 'catalog.zone_storefronts': { food: ['sf_x', 'sf_food'] } }, slugs({ sf_food: 'an-ngon' }));
    expect(cfg.zoneCards).toEqual([{ key: 'food', slug: 'an-ngon' }]);
  });

  it('chỉ lộ key và slug, không lộ mã gian hàng', async () => {
    const cfg = await withZones(ON, slugs({ sf_food: 'an-ngon' }));
    expect(JSON.stringify(cfg.zoneCards)).not.toContain('sf_food');
  });
});

describe('buildPublicConfig — zoneCutoff (TB-84)', () => {
  const stored = (extra: Record<string, unknown>) => ({ 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_food' }, ...extra });
  const withCutoff = (s: Record<string, unknown>) =>
    buildPublicConfig({ get: jest.fn(async (key: string, fallback?: unknown) => (key in s ? s[key] : fallback)) } as never, undefined, undefined, async () => new Map([['sf_food', 'an-ngon']]));

  it('có giờ hợp lệ và có thẻ khu: trả zoneCutoff', async () => {
    expect((await withCutoff(stored({ 'zones.cutoff_time': '10:00' }))).zoneCutoff).toBe('10:00');
  });

  it('khu bật mà chưa có thẻ khu nào: vẫn trả zoneCutoff (cùng hàm đọc giờ chốt với đặt đơn, nên câu "đặt trước HH:MM" web nói khớp ngày giao máy chủ lưu)', async () => {
    expect((await withCutoff({ 'zones.enabled': true, 'zones.cutoff_time': '10:00' })).zoneCutoff).toBe('10:00');
  });

  it('trống, sai dạng hoặc cờ khu tắt: không có khoá zoneCutoff (nơi gọi dùng giờ chốt mặc định 21:00)', async () => {
    for (const s of [stored({}), stored({ 'zones.cutoff_time': '' }), stored({ 'zones.cutoff_time': '25:00' }), stored({ 'zones.cutoff_time': '9:00' }), stored({ 'zones.cutoff_time': 1000 }), stored({ 'zones.cutoff_time': '10:00', 'zones.enabled': false })]) {
      expect(await withCutoff(s)).not.toHaveProperty('zoneCutoff');
    }
  });
});

describe('buildPublicConfig — zoneDaysOff', () => {
  const withOff = (v: unknown) => buildPublicConfig({ get: jest.fn(async (key: string, fallback?: unknown) => (key === 'shipping.zone_days_off' ? v : fallback)) } as never);

  it('mặc định rỗng hoặc cấu hình hỏng: không có khoá, phản hồi như trước', async () => {
    for (const v of [null, 'x', { food: { dates: [], weekdays: [] }, flower: { dates: [], weekdays: [] } }]) expect(await withOff(v)).not.toHaveProperty('zoneDaysOff');
  });

  it('có ngày nghỉ: chỉ trả khu có ngày nghỉ, đã lọc phần tử hỏng', async () => {
    expect((await withOff({ food: { dates: ['2027-01-01', 'x'], weekdays: [0] }, flower: { dates: [], weekdays: [] } })).zoneDaysOff).toEqual({ food: { dates: ['2027-01-01'], weekdays: [0] } });
  });
});

describe('buildPublicConfig — reviewUploadSigned (client bỏ gọi ký khi tắt)', () => {
  const ENV = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'REVIEW_UPLOAD_SECRET'] as const;
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => ENV.forEach((k) => (saved[k] = process.env[k])));
  afterEach(() => ENV.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))));
  const setKeys = () => {
    process.env.CLOUDINARY_CLOUD_NAME = 'c';
    process.env.CLOUDINARY_API_KEY = 'k';
    process.env.CLOUDINARY_API_SECRET = 's';
    process.env.REVIEW_UPLOAD_SECRET = 'x'.repeat(32);
  };

  it('mặc định (cờ tắt): false', async () => {
    setKeys();
    expect((await build({})).reviewUploadSigned).toBe(false);
  });

  it('cờ bật nhưng thiếu khoá: false (API ký cũng trả enabled:false)', async () => {
    ENV.forEach((k) => delete process.env[k]);
    expect((await build({ 'reviews.upload_signed_enabled': true })).reviewUploadSigned).toBe(false);
  });

  it('cờ bật và đủ khoá: true; chỉ boolean true thật', async () => {
    setKeys();
    expect((await build({ 'reviews.upload_signed_enabled': true })).reviewUploadSigned).toBe(true);
    expect((await build({ 'reviews.upload_signed_enabled': 'true' })).reviewUploadSigned).toBe(false);
  });

  it('đọc cờ lỗi: undefined (client giữ cách cũ), phần còn lại của cấu hình vẫn trả', async () => {
    setKeys();
    const cfg = await buildPublicConfig({
      get: jest.fn(async (key: string, fallback?: unknown) => {
        if (key === 'reviews.upload_signed_enabled') throw new Error('db');
        return fallback;
      }),
    } as never);
    expect(cfg.reviewUploadSigned).toBeUndefined();
    expect(cfg.chat).toBeDefined();
  });
});

describe('buildPublicConfig — articleCommentsEnabled (L12-20, articles.comments_enabled)', () => {
  it('chưa có dòng hoặc không phải boolean true: KHÔNG có khoá (cấu hình công khai không đổi một byte); true thật: articleCommentsEnabled true', async () => {
    expect('articleCommentsEnabled' in (await build({}))).toBe(false);
    expect('articleCommentsEnabled' in (await build({ 'articles.comments_enabled': false }))).toBe(false);
    expect('articleCommentsEnabled' in (await build({ 'articles.comments_enabled': 'true' }))).toBe(false);
    expect('articleCommentsEnabled' in (await build({ 'articles.comments_enabled': 1 }))).toBe(false);
    expect((await build({ 'articles.comments_enabled': true })).articleCommentsEnabled).toBe(true);
  });
});

describe('buildPublicConfig — articlePlacesEnabled (articles.places_enabled)', () => {
  it('chỉ có khoá khi cờ là boolean true thật', async () => {
    expect('articlePlacesEnabled' in (await build({}))).toBe(false);
    for (const off of [false, 'true', 1]) expect('articlePlacesEnabled' in (await build({ 'articles.places_enabled': off }))).toBe(false);
    expect((await build({ 'articles.places_enabled': true })).articlePlacesEnabled).toBe(true);
  });
});

describe('buildPublicConfig — checkoutTrustStrip (tubu-w384, checkout.trust_strip_enabled)', () => {
  it('chưa có dòng: false; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).checkoutTrustStrip).toBe(false);
    expect((await build({ 'checkout.trust_strip_enabled': true })).checkoutTrustStrip).toBe(true);
    for (const bad of ['true', 1, 'on', null]) expect((await build({ 'checkout.trust_strip_enabled': bad })).checkoutTrustStrip).toBe(false);
  });
});

describe('buildPublicConfig — foodZone (khu thực phẩm B2C, Giao bởi Chợ Deli)', () => {
  const ZONES = { 'zones.enabled': true, 'catalog.zone_storefronts': { food: 'sf_food' } };
  const slugs = async (ids: string[]) => new Map(ids.filter((id) => id === 'sf_food').map((id) => [id, 'an-ngon'] as [string, string]));
  const withZones = (stored: Record<string, unknown>) =>
    buildPublicConfig({ get: jest.fn(async (key: string, fallback?: unknown) => (key in stored ? stored[key] : fallback)) } as never, undefined, undefined, slugs);

  it('mặc định tắt: không có khoá foodZone dù khu hàng đã bật', async () => {
    expect(await withZones(ZONES)).not.toHaveProperty('foodZone');
    expect(await withZones({ ...ZONES, 'zones.food_enabled': 'true' })).not.toHaveProperty('foodZone');
    expect(await withZones({ ...ZONES, 'zones.food_enabled': false })).not.toHaveProperty('foodZone');
  });

  it('cờ food bật nhưng khu hàng tắt hoặc khu food không có gian hàng mở được: không có foodZone', async () => {
    expect(await withZones({ 'zones.food_enabled': true })).not.toHaveProperty('foodZone');
    expect(await withZones({ ...ZONES, 'zones.enabled': false, 'zones.food_enabled': true })).not.toHaveProperty('foodZone');
    expect(await withZones({ 'zones.enabled': true, 'zones.food_enabled': true, 'catalog.zone_storefronts': { gifts: 'sf_gifts' } })).not.toHaveProperty('foodZone');
  });

  it('nhãn chỉ khi gian hàng của khu food chính là food.chodeli_storefront_id: chưa đặt, khác mã, hoặc khu food có thêm gian hàng khác thì không có foodZone', async () => {
    const on = { ...ZONES, 'zones.food_enabled': true };
    expect(await withZones(on)).not.toHaveProperty('foodZone');
    expect(await withZones({ ...on, 'food.chodeli_storefront_id': '' })).not.toHaveProperty('foodZone');
    expect(await withZones({ ...on, 'food.chodeli_storefront_id': 'sf_other' })).not.toHaveProperty('foodZone');
    expect(await withZones({ ...on, 'catalog.zone_storefronts': { food: ['sf_food', 'sf_merchant2'] }, 'food.chodeli_storefront_id': 'sf_food' })).not.toHaveProperty('foodZone');
  });

  it('cả hai cờ bật và khu food mở được: trả đối tác CHODELI và nhãn đúng chữ', async () => {
    const cfg = await withZones({ ...ZONES, 'zones.food_enabled': true, 'food.chodeli_storefront_id': 'sf_food' });
    expect(cfg.foodZone).toEqual({ partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' });
    expect(cfg.zoneCards).toEqual([{ key: 'food', slug: 'an-ngon' }]);
  });
});

describe('buildPublicConfig — flowerZoneEnabled (zones.flower_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('flowerZoneEnabled' in (await build(v === undefined ? {} : { 'zones.flower_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'zones.flower_enabled': true })).flowerZoneEnabled).toBe(true);
  });
});

describe('buildPublicConfig — loyalty.scanShopShelfEnabled (loyalty.scan_shop_shelf_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) {
      expect('scanShopShelfEnabled' in (await build(v === undefined ? {} : { 'loyalty.scan_shop_shelf_enabled': v })).loyalty).toBe(false);
    }
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'loyalty.scan_shop_shelf_enabled': true })).loyalty.scanShopShelfEnabled).toBe(true);
  });
});

describe('buildPublicConfig — homePersonalFeedEnabled (home.personal_feed_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('homePersonalFeedEnabled' in (await build(v === undefined ? {} : { 'home.personal_feed_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'home.personal_feed_enabled': true })).homePersonalFeedEnabled).toBe(true);
  });
});

describe('buildPublicConfig — b2bGifting (b2b.gifting_enabled)', () => {
  const tiers = [{ minQty: 20, discountPct: 5 }, { minQty: 50, discountPct: 8 }, { minQty: 100, discountPct: 12 }, { minQty: 300, discountPct: 15 }];
  it('tắt hay thiếu: không có khoá nào, kể cả khi bảng bậc đã có', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('b2bGifting' in (await build({ 'b2b.gifting_tiers': tiers, ...(v === undefined ? {} : { 'b2b.gifting_enabled': v }) }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá, kèm bảng 5/8/12/15%', async () => {
    expect((await build({ 'b2b.gifting_enabled': true })).b2bGifting).toEqual({ tiers });
  });
});

describe('buildPublicConfig: bankTransferPaused (checkout.bank_transfer_paused)', () => {
  it('chỉ boolean true thật mới thêm khoá; tắt hay thiếu thì payload y như cũ', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('bankTransferPaused' in (await build(v === undefined ? {} : { 'checkout.bank_transfer_paused': v }))).toBe(false);
    expect((await build({ 'checkout.bank_transfer_paused': true })).bankTransferPaused).toBe(true);
  });
});

describe('buildPublicConfig — guestCartReminderEnabled (web.guest_cart_reminder_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('guestCartReminderEnabled' in (await build(v === undefined ? {} : { 'web.guest_cart_reminder_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'web.guest_cart_reminder_enabled': true })).guestCartReminderEnabled).toBe(true);
  });
});

describe('buildPublicConfig — cartShareEnabled (cart.share_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('cartShareEnabled' in (await build(v === undefined ? {} : { 'cart.share_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'cart.share_enabled': true })).cartShareEnabled).toBe(true);
  });
});

describe('buildPublicConfig — guestInviteEnabled (referral.guest_invite_enabled)', () => {
  const viral = { 'growth.referral_viral_enabled': true };
  it('tắt, thiếu hay vòng giới thiệu tắt: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('guestInviteEnabled' in (await build({ ...viral, ...(v === undefined ? {} : { 'referral.guest_invite_enabled': v }) }))).toBe(false);
    expect('guestInviteEnabled' in (await build({ 'referral.guest_invite_enabled': true }))).toBe(false);
  });
  it('cả hai cờ bật thì có khoá', async () => {
    expect((await build({ ...viral, 'referral.guest_invite_enabled': true })).guestInviteEnabled).toBe(true);
  });
});

describe('buildPublicConfig — eventWheelEntryEnabled (event_wheel.entry_enabled)', () => {
  it('tắt hay thiếu: không có khoá nào (payload y như cũ)', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('eventWheelEntryEnabled' in (await build(v === undefined ? {} : { 'event_wheel.entry_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá; không phụ thuộc cờ vòng quay vì quà còn hạn vẫn cần lối vào khi vòng quay đã tắt', async () => {
    expect((await build({ 'event_wheel.entry_enabled': true, 'event_wheel.enabled': false })).eventWheelEntryEnabled).toBe(true);
  });
});

describe('buildPublicConfig — aiConciergeEnabled (zones.ai_concierge_enabled)', () => {
  it('tắt hay thiếu (mặc định): không có khoá, web không vẽ khối trợ lý', async () => {
    for (const v of [undefined, false, 'true', 1, null]) expect('aiConciergeEnabled' in (await build(v === undefined ? {} : { 'zones.ai_concierge_enabled': v }))).toBe(false);
  });
  it('chỉ boolean true thật mới thêm khoá', async () => {
    expect((await build({ 'zones.ai_concierge_enabled': true })).aiConciergeEnabled).toBe(true);
  });
});

describe('buildPublicConfig — miniappLiveEnabled (tubu-r49, miniapp.live_enabled)', () => {
  it('chưa có dòng: false (Mini App chưa Live, web ẩn link mở Mini App); chỉ boolean true thật mới bật', async () => {
    expect((await build({})).miniappLiveEnabled).toBe(false);
    expect((await build({ 'miniapp.live_enabled': true })).miniappLiveEnabled).toBe(true);
    expect((await build({ 'miniapp.live_enabled': 'true' })).miniappLiveEnabled).toBe(false);
    expect((await build({ 'miniapp.live_enabled': 1 })).miniappLiveEnabled).toBe(false);
  });
});

describe('buildPublicConfig — dataExportEnabled (me.data_export_enabled)', () => {
  it('chưa có dòng: false; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).dataExportEnabled).toBe(false);
    expect((await build({ 'me.data_export_enabled': true })).dataExportEnabled).toBe(true);
    expect((await build({ 'me.data_export_enabled': false })).dataExportEnabled).toBe(false);
    expect((await build({ 'me.data_export_enabled': 'true' })).dataExportEnabled).toBe(false);
    expect((await build({ 'me.data_export_enabled': 1 })).dataExportEnabled).toBe(false);
  });
});

describe('buildPublicConfig — subscriptionBoxEnabled (subscriptions.box_enabled)', () => {
  it('chưa có dòng: false; chỉ boolean true thật mới bật', async () => {
    expect((await build({})).subscriptionBoxEnabled).toBe(false);
    expect((await build({ 'subscriptions.box_enabled': true })).subscriptionBoxEnabled).toBe(true);
    expect((await build({ 'subscriptions.box_enabled': 'true' })).subscriptionBoxEnabled).toBe(false);
  });
});
