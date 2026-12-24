import { CLIENT_EVENT_NAMES, checkoutZonesProp, isCheckoutZonesProp } from '@tubutree/shared-types';
import { CLIENT_EVENT_RULES, checkEventProps, looksLikePii } from './event-props';

describe('looksLikePii', () => {
  it.each([
    '0912345678',
    '091 234 5678',
    '091.234.5678',
    '+84912345678',
    '84912345678',
    'gọi 0912-345-678 nhé',
    '028 3822 1234',
    'a@b.vn',
    'khach.hang+1@gmail.com',
  ])('bắt %s', (s) => expect(looksLikePii(s)).toBe(true));

  it.each([
    'nuoc-rua-chen-fuwa3e-3-8l-ef3979',
    '3f2b0a91-0123-4567-8901-a23456789012',
    '01234567-89ab-4cde-8f01-234567890123',
    'clx0912345678abcdef',
    '/san-pham/:slug',
    '/tai-khoan/don-hang/:code',
    'TT2511160912345678X',
    '123456789',
    '1763300000000',
    'nước rửa chén 3.8L',
    '@tubutree',
  ])('không bắt %s', (s) => expect(looksLikePii(s)).toBe(false));
});

describe('checkEventProps', () => {
  it('mọi tên trong CLIENT_EVENT_NAMES đều có luật', () => {
    for (const name of CLIENT_EVENT_NAMES) expect(CLIENT_EVENT_RULES[name]).toBeDefined();
  });

  it('nhận đúng props của từng sự kiện phễu mua', () => {
    const ok: Array<[string, Record<string, unknown>]> = [
      ['screen_viewed', { route: '/san-pham/:slug', referrerRoute: null }],
      ['screen_viewed', { route: '/', referrerRoute: '/gio-hang' }],
      ['home_block_viewed', { block: 'bestSellers' }],
      ['product_card_click', { shelf: 'flash', position: 3, productSlug: 'nuoc-rua-chen-fuwa3e-3-8l-ef3979' }],
      ['product_viewed', { productSlug: 'xit-tram', hasVideo: false, imageCount: 10, inStock: true }],
      ['pdp_action', { action: 'buy_now', productSlug: 'xit-tram' }],
      ['cart_viewed', { itemCount: 2, subtotalBucket: '100-199k' }],
      ['checkout_started', { entry: 'cart_subset', itemCount: 1 }],
      ['checkout_step', { step: 'payment_method_selected', paymentMethod: 'BANK_TRANSFER' }],
      ['checkout_step', { step: 'place_order_click' }],
      ['checkout_abandoned', { lastStep: 'started' }],
      ['login_wall_shown', { from: '/thanh-toan' }],
      ['login_completed', { from: '/tai-khoan/don-hang/:code' }],
      ['review_submitted', { orderAgeDays: 0 }],
      ['return_requested', { orderAgeDays: 12 }],
    ];
    for (const [name, props] of ok) expect([name, checkEventProps(name, props)]).toEqual([name, 'ok']);
  });

  it('vẫn nhận props Mini App bản cũ đang gửi', () => {
    expect(checkEventProps('screen_viewed', { route: '/product/abc-1', prevRoute: null, msToContent: 120 })).toBe('ok');
    expect(
      checkEventProps('product_viewed', { productId: 'clx1', variationId: 'clv2', price: 195000, isFlash: false, inStock: true, listSource: 'browse' }),
    ).toBe('ok');
    expect(checkEventProps('checkout_started', { itemCount: 2, subtotal: 195000, entry: 'buy_now', isSubset: true })).toBe('ok');
    expect(checkEventProps('client_error', { kind: 'render', route: '/order/TT1', messageHash: '-1x2abc' })).toBe('ok');
    expect(checkEventProps('app_opened', {})).toBe('ok');
    expect(checkEventProps('reorder_clicked', { source: 'order_card', orderCode: 'TT-2511-AB', variationId: 'v1' })).toBe('ok');
  });

  it('checkout_started.zones: chỉ tên khu cố định, đúng thứ tự, không lặp; thiếu khoá vẫn nhận (bản app cũ)', () => {
    for (const zones of ['household', 'food', 'flower', 'household+food', 'food+flower', 'household+food+flower']) {
      expect([zones, checkEventProps('checkout_started', { entry: 'cart', itemCount: 2, zones })]).toEqual([zones, 'ok']);
    }
    for (const zones of ['', 'food+household', 'food+food', 'food,flower', ' food', 'food+', 'gao-st25', 'household+food+flower+food', 3, null]) {
      expect([zones, checkEventProps('checkout_started', { entry: 'cart', itemCount: 2, zones })]).toEqual([zones, 'bad_value']);
    }
    expect(checkEventProps('checkout_started', { entry: 'cart', itemCount: 2 })).toBe('ok');
  });

  it('checkoutZonesProp: khu theo cờ dòng máy chủ gắn, thứ tự cố định, dòng không cờ là Gia dụng; luôn qua isCheckoutZonesProp', () => {
    expect(checkoutZonesProp([])).toBeUndefined();
    expect(checkoutZonesProp([{}, { foodLine: true }])).toBe('household+food');
    expect(checkoutZonesProp([{ flowerLine: true }, { foodLine: true }, { foodLine: true }])).toBe('food+flower');
    expect(checkoutZonesProp([{ flowerLine: true, foodLine: true }])).toBe('flower');
    for (const lines of [[{}], [{ foodLine: true }], [{ flowerLine: true }, {}], [{}, { foodLine: true }, { flowerLine: true }]]) {
      expect(isCheckoutZonesProp(checkoutZonesProp(lines))).toBe(true);
    }
  });

  it('scan_funnel chỉ nhận một bước trong danh sách, không nhận khoá thừa (mã đơn, SĐT) hay bước tự do', () => {
    for (const step of ['view', 'form', 'camera', 'manual', 'decoded', 'shelf', 'add', 'order']) expect(checkEventProps('scan_funnel', { step })).toBe('ok');
    expect(checkEventProps('scan_funnel', { step: 'submit' })).not.toBe('ok');
    expect(checkEventProps('scan_funnel', {})).not.toBe('ok');
    expect(checkEventProps('scan_funnel', { step: 'view', code: 'SPX123456789' })).not.toBe('ok');
    expect(checkEventProps('scan_funnel', { step: '0912345678' })).not.toBe('ok');
  });

  it('client_error.route chỉ nhận đường dẫn, không nhận câu chữ tự do hiện lên bảng admin', () => {
    expect(checkEventProps('client_error', { kind: 'render', route: 'Lỗi cổng thanh toán, gọi 09xx xử lý gấp', messageHash: 'abc' })).not.toBe('ok');
  });

  it('từ chối khoá ngoài danh sách trắng', () => {
    expect(checkEventProps('pdp_action', { action: 'share', productSlug: 'a', phone: '1' })).toBe('unknown_key');
    expect(checkEventProps('cart_viewed', { itemCount: 1, subtotalBucket: '0-99k', subtotal: 50000 })).toBe('unknown_key');
    expect(checkEventProps('home_block_viewed', { block: 'flash', name: 'An' })).toBe('unknown_key');
  });

  it('từ chối thiếu khoá bắt buộc và giá trị sai khuôn', () => {
    expect(checkEventProps('pdp_action', { action: 'add_to_cart' })).toBe('missing_key');
    expect(checkEventProps('pdp_action', { action: 'delete_all', productSlug: 'a' })).toBe('bad_value');
    expect(checkEventProps('product_card_click', { shelf: 'flash', position: 0, productSlug: 'a' })).toBe('bad_value');
    expect(checkEventProps('product_card_click', { shelf: 'flash', position: 1.5, productSlug: 'a' })).toBe('bad_value');
    expect(checkEventProps('cart_viewed', { itemCount: 1, subtotalBucket: '195000' })).toBe('bad_value');
    expect(checkEventProps('screen_viewed', { route: 'san-pham' })).toBe('bad_value');
    expect(checkEventProps('screen_viewed', { route: '/san-pham?q=x' })).toBe('bad_value');
    expect(checkEventProps('product_viewed', { productSlug: 'a', hasVideo: 'yes' })).toBe('bad_value');
  });

  it('từ chối chuỗi giống SĐT hoặc email kể cả khi đúng khuôn', () => {
    expect(checkEventProps('product_card_click', { shelf: 'search', position: 1, productSlug: '0912345678' })).toBe('pii');
    expect(checkEventProps('search_performed', { q: 'sdt 0912 345 678', resultsCount: 0 })).toBe('pii');
    expect(checkEventProps('search_performed', { q: 'an@gmail.com', resultsCount: 0 })).toBe('pii');
    expect(checkEventProps('screen_viewed', { route: '/0912345678' })).toBe('pii');
  });

  it('chữ số và ＠ toàn khổ (bàn phím IME) vẫn bị coi là SĐT/email; số đo ngắn toàn khổ vẫn qua', () => {
    expect(looksLikePii('sdt ０９１２ ３４５ ６７８')).toBe(true);
    expect(looksLikePii('an＠gmail．com')).toBe(true);
    expect(checkEventProps('search_performed', { q: 'sdt ０９１２３４５６７８', resultsCount: 0 })).toBe('pii');
    // `search_zero_result.q` có luật riêng (isShareableSearchTerm): dãy từ 6 chữ số hay `＠` là giá trị sai.
    expect(checkEventProps('search_zero_result', { q: 'mã ９１２３４５', hadSuggestion: false })).toBe('bad_value');
    expect(checkEventProps('search_zero_result', { q: 'chị lan＠gmail', hadSuggestion: false })).toBe('bad_value');
    expect(checkEventProps('search_zero_result', { q: 'mã ٩١٢٣٤٥', hadSuggestion: false })).toBe('bad_value');
    expect(checkEventProps('search_zero_result', { q: 'kem ５０ml', hadSuggestion: false })).toBe('ok');
    expect(checkEventProps('search_zero_result', { q: 'mã 91234', hadSuggestion: false })).toBe('ok');
  });

  it('green_card_shared: thẻ nhựa đã giảm của đơn gửi kèm nơi gửi; nơi lạ hay mã đơn thì bỏ', () => {
    expect(checkEventProps('green_card_shared', { method: 'share' })).toBe('ok');
    expect(checkEventProps('green_card_shared', { method: 'copy', surface: 'order' })).toBe('ok');
    expect(checkEventProps('green_card_shared', { method: 'share', surface: 'account' })).toBe('ok');
    expect(checkEventProps('green_card_shared', { method: 'share', surface: 'guest_order' })).toBe('ok');
    expect(checkEventProps('green_card_shared', { method: 'copy', surface: 'home' })).toBe('bad_value');
    expect(checkEventProps('green_card_shared', { method: 'copy', surface: 'order', orderCode: 'TUBU1' })).toBe('unknown_key');
  });

  it('order_zalo_friend_click: nhận nơi bấm trang chuyển khoản (w39-02) cùng hai nơi cũ; nơi lạ thì bỏ', () => {
    expect(checkEventProps('order_zalo_friend_click', { from: 'bank_transfer' })).toBe('ok');
    expect(checkEventProps('order_zalo_friend_click', { from: 'success' })).toBe('ok');
    expect(checkEventProps('order_zalo_friend_click', { from: 'order_detail' })).toBe('ok');
    expect(checkEventProps('order_zalo_friend_click', { from: 'checkout' })).toBe('bad_value');
    expect(checkEventProps('order_zalo_friend_click', {})).not.toBe('ok');
  });

  it('zalo_login: đủ bốn bước, lý do lỗi theo danh sách; không nhận mã, state hay chữ tự do', () => {
    const base = { flow: 'login', webview: true, from: '/quay-qua' };
    for (const step of ['start', 'ok', 'back']) expect(checkEventProps('zalo_login', { ...base, step })).toBe('ok');
    expect(checkEventProps('zalo_login', { ...base, step: 'error', reason: 'state' })).toBe('ok');
    expect(checkEventProps('zalo_login', { ...base, step: 'error', reason: 'Invalid csrf token' })).toBe('bad_value');
    for (const via of ['zalo', 'desktop', 'app', 'no_app']) expect(checkEventProps('zalo_login', { ...base, step: 'start', via })).toBe('ok');
    expect(checkEventProps('zalo_login', { ...base, step: 'start', via: 'Safari 18' })).toBe('bad_value');
    expect(checkEventProps('zalo_login', { ...base, step: 'ok', state: 'abc' })).toBe('unknown_key');
    expect(checkEventProps('zalo_login', { step: 'ok', flow: 'login', from: '/' })).toBe('missing_key');
  });

  it('guest_cart_reminder: chỉ nhận hiện, mở giỏ, ẩn, đặt hàng; không mang món hay số tiền', () => {
    for (const action of ['shown', 'open', 'dismiss', 'ordered']) expect(checkEventProps('guest_cart_reminder', { action })).toBe('ok');
    expect(checkEventProps('guest_cart_reminder', { action: 'khac' })).toBe('bad_value');
    expect(checkEventProps('guest_cart_reminder', {})).toBe('missing_key');
    expect(checkEventProps('guest_cart_reminder', { action: 'shown', total: 1 })).toBe('unknown_key');
  });

  it('campaign_banner_click / campaign_landing_view: chỉ nhận id chiến dịch; khoá lạ, thiếu id hay id sai khuôn thì bỏ', () => {
    for (const name of ['campaign_banner_click', 'campaign_landing_view']) {
      expect(checkEventProps(name, { campaignId: 'clx9campaign01' })).toBe('ok');
      expect(checkEventProps(name, { campaignId: 'camp_1-A' })).toBe('ok');
      expect(checkEventProps(name, {})).toBe('missing_key');
      expect(checkEventProps(name, { campaignId: 'tet-2026/slug' })).toBe('bad_value');
      expect(checkEventProps(name, { campaignId: 'a'.repeat(65) })).toBe('bad_value');
      expect(checkEventProps(name, { campaignId: 'clx1', slug: 'tet-2026' })).toBe('unknown_key');
      expect(checkEventProps(name, { campaignId: 'clx1', phone: '0912345678' })).toBe('unknown_key');
    }
  });

  it('seller_link_opened: chỉ nhận mã link gửi tay đúng khuôn; SĐT, chiến dịch khác hay khoá lạ thì bỏ', () => {
    expect(checkEventProps('seller_link_opened', { link: 'ban-zalo-khach-refill' })).toBe('ok');
    expect(checkEventProps('seller_link_opened', {})).toBe('missing_key');
    expect(checkEventProps('seller_link_opened', { link: 'xmas-wheel-2026' })).toBe('bad_value');
    expect(checkEventProps('seller_link_opened', { link: 'ban-zalo-0912345678' })).toBe('bad_value');
    expect(checkEventProps('seller_link_opened', { link: 'ban-zalo-a', phone: '0912345678' })).toBe('unknown_key');
  });

  it('noel_action (w58-02): chỉ thao tác và món cố định; mã khách, mã mời, nội dung thiệp thì bỏ', () => {
    expect(checkEventProps('noel_action', { action: 'share_tap' })).toBe('ok');
    expect(checkEventProps('noel_action', { action: 'snow_off' })).toBe('ok');
    expect(checkEventProps('noel_action', { action: 'snow_on' })).toBe('ok');
    expect(checkEventProps('noel_action', { action: 'ornament_unlock', slot: 'gifts' })).toBe('ok');
    expect(checkEventProps('noel_action', { action: 'ornament_on', slot: 'baubles' })).toBe('ok');
    expect(checkEventProps('noel_action', { action: 'ornament_off', slot: 'wreath' })).toBe('ok');
    expect(checkEventProps('noel_action', {})).toBe('missing_key');
    expect(checkEventProps('noel_action', { action: 'tree_shake' })).toBe('bad_value');
    expect(checkEventProps('noel_action', { action: 'ornament_on', slot: 'santa' })).toBe('bad_value');
    expect(checkEventProps('noel_action', { action: 'share_tap', refCode: 'ABC123' })).toBe('unknown_key');
    expect(checkEventProps('noel_action', { action: 'share_tap', text: 'gọi 0912345678' })).toBe('unknown_key');
  });

  it('tên không có luật → bỏ', () => {
    expect(checkEventProps('order_paid', {})).toBe('unknown_key');
  });
});
