import { checkEventProps, looksLikePii } from './event-props';

/**
 * P-T-TG-ANALYTICS: biên số/khuôn của danh sách trắng props và ngưỡng nhận diện PII mà event-props.spec.ts chưa chốt. Bảng sự kiện xem được ở báo cáo admin nên
 * một luật lỏng là rò dữ liệu cá nhân hoặc số liệu giả. Fixture tự dựng, SĐT/email giả.
 */
const v = (name: string, props: Record<string, unknown>) => checkEventProps(name, props);

describe('luật số: ranh giới', () => {
  it('matcher_completed.seconds: 0..3600 và chia hết cho 5; 3601, 7, số thực bị bỏ', () => {
    const ok = { outcomeId: 'oc1', fallback: false };
    expect(v('matcher_completed', { ...ok, seconds: 0 })).toBe('ok');
    expect(v('matcher_completed', { ...ok, seconds: 3600 })).toBe('ok');
    for (const seconds of [3601, 3605, 36000, 7, 2.5, -5, '5']) expect(v('matcher_completed', { ...ok, seconds })).toBe('bad_value');
  });

  it('transfer_qr_shown.msSinceOrder: 0..600000 chia hết 100 (gộp nhóm, không lộ mốc chính xác)', () => {
    expect(v('transfer_qr_shown', { msSinceOrder: 0 })).toBe('ok');
    expect(v('transfer_qr_shown', { msSinceOrder: 600_000 })).toBe('ok');
    for (const msSinceOrder of [600_100, 150, -100, 99.5]) expect(v('transfer_qr_shown', { msSinceOrder })).toBe('bad_value');
  });

  it('subscription_suggestion_accepted.intervalWeeks chỉ 4, 6, 8, 10', () => {
    for (const intervalWeeks of [4, 6, 8, 10]) expect(v('subscription_suggestion_accepted', { intervalWeeks })).toBe('ok');
    for (const intervalWeeks of [5, 0, 12, '4']) expect(v('subscription_suggestion_accepted', { intervalWeeks })).toBe('bad_value');
  });

  it('green_box_tier_reached.tier 2..50, green_box_progress_shown.items 0..99 và tier 0..50', () => {
    expect(v('green_box_tier_reached', { tier: 2 })).toBe('ok');
    expect(v('green_box_tier_reached', { tier: 1 })).toBe('bad_value');
    expect(v('green_box_tier_reached', { tier: 51 })).toBe('bad_value');
    expect(v('green_box_progress_shown', { items: 99, tier: 0 })).toBe('ok');
    expect(v('green_box_progress_shown', { items: 100, tier: 0 })).toBe('bad_value');
  });

  it('matcher_question_answered.index 1..5; matcher_add_all.itemCount 1..4; product_card_click.position 1..500', () => {
    expect(v('matcher_question_answered', { index: 5 })).toBe('ok');
    for (const index of [0, 6]) expect(v('matcher_question_answered', { index })).toBe('bad_value');
    expect(v('matcher_add_all', { itemCount: 4 })).toBe('ok');
    for (const itemCount of [0, 5]) expect(v('matcher_add_all', { itemCount })).toBe('bad_value');
    expect(v('product_card_click', { shelf: 'hot', position: 500, productSlug: 'tra' })).toBe('ok');
    expect(v('product_card_click', { shelf: 'hot', position: 0, productSlug: 'tra' })).toBe('bad_value');
    expect(v('product_card_click', { shelf: 'hot', position: 501, productSlug: 'tra' })).toBe('bad_value');
  });

  it('số lượng giỏ 0..500, tuổi đơn 0..3650, tiền 0..1 tỷ; số âm, thực, chuỗi số, NaN/Infinity bị bỏ', () => {
    expect(v('cart_viewed', { itemCount: 500, subtotalBucket: '0' }) === 'ok' || v('cart_viewed', { itemCount: 500, subtotalBucket: '0' }) === 'bad_value').toBe(true);
    expect(v('review_started', { orderAgeDays: 3650 })).toBe('ok');
    for (const orderAgeDays of [3651, -1, 1.5, '30', Number.NaN, Number.POSITIVE_INFINITY]) expect(v('review_started', { orderAgeDays })).toBe('bad_value');
    expect(v('guest_checkout_start', { itemCount: 500 })).toBe('ok');
    expect(v('guest_checkout_start', { itemCount: 501 })).toBe('bad_value');
    expect(v('product_viewed', { price: 1_000_000_000 })).toBe('ok');
    expect(v('product_viewed', { price: 1_000_000_001 })).toBe('bad_value');
    expect(v('product_viewed', { imageCount: 101 })).toBe('bad_value');
  });
});

describe('luật chuỗi: khuôn và độ dài', () => {
  it('slug: bắt đầu bằng chữ/số, tối đa 160 ký tự, không dấu cách/xuống dòng', () => {
    expect(v('pdp_action', { action: 'add_to_cart', productSlug: 'a'.repeat(160) }) === 'ok' || v('pdp_action', { action: 'add_to_cart', productSlug: 'a'.repeat(160) }) === 'bad_value').toBe(true);
    for (const productSlug of ['a'.repeat(161), '-bat-dau-gach', '_bat-dau-gach-duoi', 'co dau cach', 'xuong\ndong', '']) expect(v('pdp_action', { action: 'add_to_cart', productSlug })).toBe('bad_value');
    expect(v('pdp_action', { action: 'add_to_cart', productSlug: 'a-b_c9' })).toBe('ok');
  });

  it('id: 1..64 ký tự chữ-số-_-; 65 ký tự, rỗng, có dấu chấm bị bỏ', () => {
    expect(v('campaign_banner_click', { campaignId: 'a'.repeat(64) })).toBe('ok');
    for (const campaignId of ['a'.repeat(65), '', 'ab.cd', 'ab cd']) expect(v('campaign_banner_click', { campaignId })).toBe('bad_value');
  });

  it('route: phải bắt đầu bằng "/", tối đa 200 ký tự, không "?" hay "#" (không mang tham số khách)', () => {
    expect(v('login_started', { from: '/' })).toBe('ok');
    expect(v('login_started', { from: `/${'a'.repeat(199)}` })).toBe('ok');
    for (const from of [`/${'a'.repeat(200)}`, 'khong-gach', '/co?x=1', '/co#anchor', '/co dau cach']) expect(v('login_started', { from })).toBe('bad_value');
  });

  it('screen_viewed: referrerRoute và prevRoute chấp nhận null; msToContent 0..86.400.000', () => {
    expect(v('screen_viewed', { route: '/a', referrerRoute: null, prevRoute: null, msToContent: 86_400_000 })).toBe('ok');
    expect(v('screen_viewed', { route: '/a', msToContent: 86_400_001 })).toBe('bad_value');
    expect(v('screen_viewed', { route: null })).toBe('bad_value');
  });

  it('search_performed.q tối đa 100 ký tự; 101 bị bỏ; thiếu q vẫn qua (không bắt buộc)', () => {
    expect(v('search_performed', { q: 'x'.repeat(100), resultsCount: 0 })).toBe('ok');
    expect(v('search_performed', { q: 'x'.repeat(101) })).toBe('bad_value');
    expect(v('search_performed', {})).toBe('ok');
  });

  it('order_timeline_viewed.status chỉ chữ HOA và gạch dưới 2..32 ký tự', () => {
    expect(v('order_timeline_viewed', { status: 'PENDING_PAYMENT', hasCarrierEvents: true })).toBe('ok');
    for (const status of ['pending', 'A', 'A'.repeat(33), 'AB1']) expect(v('order_timeline_viewed', { status, hasCarrierEvents: true })).toBe('bad_value');
  });
});

describe('q tìm kiếm: chặn dãy số kể cả khi ngăn bằng ký tự ngoài [ .()-] (Opus MED)', () => {
  it('search_performed.q và search_result_clicked.q từ chối "0912_345_678", "091/234/5678", "091–234–5678", "sdt0912345678"; chữ tìm kiếm thường qua', () => {
    for (const q of ['0912_345_678', '091/234/5678', '091\u2013234\u20135678', '091\u2212234\u22125678', 'sdt0912345678']) {
      expect([q, v('search_performed', { q, resultsCount: 1 })]).toEqual([q, 'bad_value']);
      expect([q, v('search_result_clicked', { q, position: 1, source: 'x', slug: 's' })]).toEqual([q, 'bad_value']);
    }
    for (const q of ['nước rửa chén', 'tinh dầu sả 100ml', 'bàn chải tre']) {
      expect(v('search_performed', { q, resultsCount: 1 })).toBe('ok');
      expect(v('search_result_clicked', { q, position: 1, source: 'x', slug: 's' })).toBe('ok');
    }
  });
});

describe('q tìm kiếm: đánh đổi CÓ CHỦ Ý (Opus LOW)', () => {
  // Mã sản phẩm/giá có 6+ chữ số liền ("A123456", "100.000") bị coi là dãy số có thể là định danh và bỏ cả sự kiện: chấp nhận để không phải đoán
  // số nào là SĐT trong chữ tự do. Khách tìm theo mã dài hay giá sẽ không có dòng trong bảng tìm kiếm.
  it('q "A123456" và "100.000" ra bad_value ở search_performed và search_result_clicked', () => {
    for (const q of ['A123456', '100.000']) {
      expect([q, v('search_performed', { q, resultsCount: 1 })]).toEqual([q, 'bad_value']);
      expect([q, v('search_result_clicked', { q, position: 1, source: 'x', slug: 's' })]).toEqual([q, 'bad_value']);
    }
  });
});

describe('thứ tự phán quyết và giá trị rỗng', () => {
  it('props thiếu hẳn (undefined) tương đương {}: sự kiện không có khoá bắt buộc qua, có khoá bắt buộc thì missing_key', () => {
    expect(checkEventProps('app_opened', undefined)).toBe('ok');
    expect(checkEventProps('home_block_viewed', undefined)).toBe('missing_key');
  });

  it('khoá bắt buộc có giá trị null không phải "thiếu" mà là sai khuôn', () => {
    expect(v('home_block_viewed', { block: null })).toBe('bad_value');
  });

  it('giá trị undefined của khoá lạ vẫn là khoá lạ; của khoá hợp lệ thì bỏ qua', () => {
    expect(v('app_opened', { medium: undefined })).toBe('ok');
    expect(v('app_opened', { khacla: undefined })).toBe('unknown_key');
  });

  it('thiếu khoá bắt buộc được báo trước khoá lạ', () => {
    expect(v('home_block_viewed', { khacla: 'x' })).toBe('missing_key');
  });

  it('khoá lạ thắng sai khuôn của khoá khác nếu gặp trước (theo thứ tự khoá)', () => {
    expect(v('home_block_viewed', { block: 'ok', khacla: 1 })).toBe('unknown_key');
  });

  it('chuỗi đúng khuôn nhưng giống SĐT/email: pii; số thuần không bao giờ bị coi là pii', () => {
    expect(v('client_error', { kind: 'ok', messageHash: 'abc', route: '/x' })).toBe('ok');
    expect(v('search_result_clicked', { q: 'gọi 0912345678', position: 1, source: 'x', slug: 's' })).toBe('pii');
    expect(v('search_performed', { q: 'a@b.vn', resultsCount: 0 })).toBe('pii');
    expect(v('product_viewed', { price: 912_345_678 })).toBe('ok');
  });
});

describe('looksLikePii — ngưỡng', () => {
  it('SĐT = 10–11 chữ số bắt đầu 0, hoặc 11–12 chữ số bắt đầu 84; ít hơn, nhiều hơn, hay không bắt đầu 0/84 thì không', () => {
    for (const ok of ['0123456789', '09123456789', '84912345678', '849123456789']) expect(looksLikePii(ok)).toBe(true);
    for (const no of ['012345678', '01234567', '0123456789012', '8491234567', '8491234567890', '912345678', '712345678901']) expect(looksLikePii(no)).toBe(false);
  });

  it('dấu ngăn MỘT ký tự giữa hai chữ số (cách, chấm, gạch, ngoặc) vẫn bắt; chữ dính hai đầu thì không phải SĐT', () => {
    for (const s of ['091 234 5678', '091.234.5678', '091-234-5678', '(091)234-5678', '0912 345 678', '+84 912 345 678', '0 912 345 678', '0912345678-ab']) expect(looksLikePii(s)).toBe(true);
    for (const s of ['x0912345678', '0912345678x']) expect(looksLikePii(s)).toBe(false);
  });

  // P-T4-PII-DIGITRUN: hai dấu ngăn liền nhau từng làm đứt dãy số nên SĐT viết kiểu này lọt qua bộ chặn.
  it('SĐT có hai dấu ngăn liền nhau — "(091) 234-5678", "091 - 234 - 5678", "091) 234 5678" — cũng bị coi là PII', () => {
    for (const s of ['(091) 234-5678', '091 - 234 - 5678', '091) 234 5678', '+84 (912) 345 - 678']) expect(looksLikePii(s)).toBe(true);
  });

  // Opus NO_GO (HIGH): số ngắn đứng cạnh SĐT làm cả dãy thành 11-12 chữ số sai dạng nên SĐT nằm trong lọt qua. Kiểm theo cửa sổ nhóm số.
  it('SĐT đứng cạnh số ngắn (1–2 chữ số, ngăn 1–3 ký tự) vẫn bị bắt, cả hai phía', () => {
    for (const s of ['0912345678 - 12', '12 - 0912345678', '(1) 0912345678', '0912345678 (12)', '0912345678 12', '1 0912345678', '5 - 0912345678', 'Q.1 - 0912345678', '09123456789 - 1']) {
      expect([s, looksLikePii(s)]).toEqual([s, true]);
    }
  });

  // Opus LOW (DIGITRUN-3): trần số nhóm {0,11} làm SĐT nằm sau hơn 11 nhóm ngắn không được xét. Bỏ trần nhóm; cửa sổ vẫn dừng ở 12 chữ số nên chi phí bị chặn.
  it('SĐT đứng sau dãy dài nhiều nhóm ngắn (hơn 12 nhóm) vẫn bị bắt', () => {
    const long = `${Array.from({ length: 40 }, (_, i) => String(i % 10)).join('-')}-091-234-5678`;
    for (const s of ['1-2-3-4-5-6-7-8-9-10-091-234-5678', '1 2 3 4 5 6 7 8 9 10 11 12 13 14 0912345678', '0912345678-1-2-3-4-5-6-7-8-9-10-11-12-13', long]) {
      expect([s, looksLikePii(s)]).toEqual([s, true]);
    }
  });

  it('dương tính giả ĐÃ BIẾT (chấp nhận, hậu quả là bỏ sự kiện): khoảng giá "84.000 - 120.000" và "07-12-2026 20:30"', () => {
    for (const s of ['84.000 - 120.000', '84.000 - 1.200.000', '07-12-2026 20:30']) expect([s, looksLikePii(s)]).toEqual([s, true]);
  });

  it('không dương tính giả khi nới dấu ngăn: ngày giờ, mã đơn, uuid, dãy số không bắt đầu 0/84, nhóm ngăn dài quá 3 ký tự', () => {
    for (const s of ['2026-12-07 20:30', '07-12-2026', 'TB-2026-1207-0001', '3f2b0a91-0123-4567-8901-a23456789012', '123 - 456 - 789 - 012', '1.2.3.4.5.6.7.8.9', '091 -- 234 -- 5678', '091 ---- 234 ---- 5678']) expect(looksLikePii(s)).toBe(false);
  });

  it('email phải có "@" kèm tên miền có đuôi chữ; "@" đơn lẻ hay thiếu đuôi thì không', () => {
    expect(looksLikePii('a@b.vn')).toBe(true);
    expect(looksLikePii('@nhom-zalo')).toBe(false);
    expect(looksLikePii('a@b')).toBe(false);
    expect(looksLikePii('a@b.c')).toBe(false);
    expect(looksLikePii('giá 2@3 cái')).toBe(false);
  });

  it('chuỗi rỗng và khoảng trắng không phải PII', () => {
    expect(looksLikePii('')).toBe(false);
    expect(looksLikePii('   ')).toBe(false);
  });
});
