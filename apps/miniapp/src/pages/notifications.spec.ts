import { describe, it, expect, vi } from 'vitest';

const flags = vi.hoisted(() => ({ subscriptions: false }));
vi.mock('../utils/features', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get SUBSCRIPTIONS_IN_MINIAPP() {
    return flags.subscriptions;
  },
}));

// Trang kéo zmp-ui/zmp-sdk (cần môi trường Zalo/DOM) — test chỉ nhắm helper thuần nên thay bằng stub rỗng.
vi.mock('zmp-ui', () => ({
  Box: () => null, Page: () => null, Text: () => null, Button: () => null, Sheet: () => null,
  Checkbox: () => null, Radio: () => null, Switch: () => null,
  useNavigate: () => () => undefined,
  useSnackbar: () => ({ openSnackbar: () => undefined, closeSnackbar: () => undefined }),
}));
vi.mock('zmp-sdk/apis', () => ({ vibrate: () => undefined, setStorage: async () => ({}), getStorage: async () => ({}), removeStorage: async () => ({}) }));

import { notificationAction, notificationMeta, notificationNote, notificationOrderLink } from './notifications';
import { reminderFallbackPath } from '../components/reorder/reorder-reminder';

/**
 * Nhãn nhóm thông báo theo templateCode. Trước đây mọi mã DEALER_* (thưởng doanh số quý, yêu cầu
 * nhận thưởng) và OPS_* (báo động vận hành gửi tài khoản ADMIN — admin đăng nhập mini app vẫn thấy
 * trong danh sách) rơi về nhãn chung "Thông báo".
 */
describe('notificationMeta', () => {
  it('XU_CONVERTED (báo xu đã thành Điểm Xanh) → nhóm Điểm Xanh', () => {
    expect(notificationMeta('XU_CONVERTED').title).toBe('Điểm Xanh');
  });

  it.each([
    ['REFERRAL_REWARD_PAID', 'Thưởng giới thiệu bạn bè'],
    ['REFERRAL_MILESTONE_PAID', 'Thưởng mốc giới thiệu'],
    ['REFERRAL_REWARD_REVOKED', 'Thu lại thưởng giới thiệu'],
  ])('%s (tin cho người mời) → %s, không rơi về nhãn chung', (code, title) => {
    expect(notificationMeta(code).title).toBe(title);
  });

  it.each([
    'DEALER_BONUS_PAID',
    'DEALER_REWARD_CLAIM_NEW',
    'DEALER_REWARD_CLAIM_APPROVED',
    'DEALER_REWARD_CLAIM_REJECTED',
    'DEALER_REWARD_CLAIM_PAID',
  ])('%s → nhóm Đại lý', (code) => {
    expect(notificationMeta(code).title).toBe('Đại lý');
  });

  it.each([
    ['RETURN_REQUESTED', 'Đã nhận yêu cầu đổi/trả'],
    ['RETURN_APPROVED_DETAIL', 'Yêu cầu đổi/trả đã duyệt'],
    ['RETURN_RECEIVED', 'Tubu đã nhận lại hàng'],
    ['RETURN_REJECTED', 'Yêu cầu đổi/trả bị từ chối'],
  ])('%s → tiêu đề đọc được, không rơi về "Thông báo" (R6-BUYER-4)', (code, title) => {
    expect(notificationMeta(code).title).toBe(title);
  });

  it('OPS_* → Cảnh báo vận hành', () => {
    expect(notificationMeta('OPS_GOMDON_ALERT').title).toBe('Cảnh báo vận hành');
  });

  it('giữ nguyên các nhóm cũ + fallback', () => {
    expect(notificationMeta('ORDER_CONFIRMED').title).toBe('Đơn đã xác nhận');
    expect(notificationMeta('ORDER_CANCELLED').title).toBe('Cập nhật đơn hàng');
    expect(notificationMeta('FLASH_REMINDER').title).toBe('Giờ vàng');
    expect(notificationMeta('SOMETHING_NEW').title).toBe('Thông báo');
  });

  // A1-01=A2-06=A3-02: trước đây REORDER_REMINDER rơi về nhãn chung "Thông báo" (Bell) — khách
  // không phân biệt được đây là nhắc mua lại với mọi thông báo chung chung khác.
  it('REORDER_REMINDER → nhóm Nhắc mua lại', () => {
    expect(notificationMeta('REORDER_REMINDER').title).toBe('Nhắc mua lại');
  });
});

describe('đích dự phòng của CTA "Mua lại ngay" (reminderFallbackPath — A1-01=A2-06=A3-02)', () => {
  it('có product_slug trong payload → điều hướng thẳng tới trang sản phẩm', () => {
    expect(reminderFallbackPath({ product_slug: 'dau-goi-visante-500ml' })).toBe('/product/dau-goi-visante-500ml');
  });

  it('không có slug (đơn cũ trước khi OrderItem có cột productSlug) → /orders (spec 4a.4) thay vì link hỏng /product/', () => {
    expect(reminderFallbackPath({ product: 'Dầu gội Visante 500ml' })).toBe('/orders');
    expect(reminderFallbackPath(undefined)).toBe('/orders');
  });

  it('slug có ký tự cần encode → encodeURIComponent đúng (mirror flashSlug cùng file)', () => {
    expect(reminderFallbackPath({ product_slug: 'sữa tắm/đặc biệt' })).toBe(
      `/product/${encodeURIComponent('sữa tắm/đặc biệt')}`,
    );
  });
});

describe('REORDER_REMINDER không vô tình khớp CTA khác (isGame/isCart/isLoyalty heuristic theo body text)', () => {
  // Body thật (seed.ts nt-reorder): '{{product}} của bạn dự kiến sắp hết. Đặt lại ngay để không
  // gián đoạn nhé! 🛒' — emoji 🛒 KHÔNG phải chữ "giỏ" nên isCart (/giỏ/i) không khớp nhầm.
  it('body mẫu thật của REORDER_REMINDER không chứa từ khoá "giỏ"', () => {
    const body = 'Dầu gội Visante 500ml của bạn dự kiến sắp hết. Đặt lại ngay để không gián đoạn nhé! 🛒';
    expect(/giỏ/i.test(body)).toBe(false);
  });
});

describe('notificationOrderLink', () => {
  it('thông báo đơn của chính khách → có nút xem đơn', () => {
    expect(notificationOrderLink('ORDER_SHIPPING', 'TUBU1')).toBe(true);
    expect(notificationOrderLink('ORDER_SHIPPING', undefined)).toBe(true);
    expect(notificationOrderLink('INVOICE_ISSUED', 'TUBU1')).toBe(true);
  });

  // Báo động OPS mang order_code của đơn KHÁCH KHÁC — GET /orders/:code chỉ trả đơn của chính
  // người xem (404 với admin), nên nút "Xem chi tiết đơn hàng" dẫn tới màn lỗi.
  it('OPS_* có order_code của khách khác → KHÔNG hiện nút xem đơn', () => {
    expect(notificationOrderLink('OPS_GOMDON_ALERT', 'TUBU1')).toBe(false);
  });
});

describe('notificationAction — nút theo loại tin, không dò nội dung (C-085)', () => {
  const to = (code: string, data?: Record<string, string>) => {
    const a = notificationAction(code, data);
    return a?.kind === 'link' ? a.to : a?.kind ?? null;
  };

  it('tin giảm giá → mở đúng sản phẩm; thiếu slug thì về Yêu thích', () => {
    expect(to('PRICE_DROP_ALERT', { product: 'Cây lau nhà', product_slug: 'cay-lau-nha' })).toBe('/product/cay-lau-nha');
    expect(to('PRICE_DROP_ALERT', { product: 'X' })).toBe('/wishlist');
  });

  it('tin cộng đồng → Cộng đồng (có post_id thì mở thẳng bài)', () => {
    expect(to('COMMUNITY_NEW_ANSWER', { author: 'Lan', title: 'Cây khô lá?' })).toBe('/feed');
    expect(to('COMMUNITY_BEST_ANSWER', { post_id: 'p1' })).toBe('/feed/p1');
  });

  it('chữ "cây"/"giỏ" trong dữ liệu không đổi hướng nút: chỉ templateCode quyết định', () => {
    expect(to('ORDER_SHIPPING', { order_code: 'TUBU1', product: 'Chậu cây, giỏ tre' })).toBe('/order/TUBU1');
    expect(to('WINBACK_VOUCHER', { product: 'vườn cây' })).toBe('/loyalty');
  });

  it.each([
    ['GAME_TREE_THIRSTY', '/game'],
    ['CART_ABANDONED', '/cart'],
    ['VOUCHER_EXPIRING', '/offers?tab=wallet'],
    ['BIRTHDAY_VOUCHER', '/loyalty'],
    ['POINTS_EXPIRING', '/loyalty'],
    ['XU_CONVERTED', '/loyalty'],
    ['REFERRAL_REWARD_PAID', '/loyalty'],
    ['REFERRAL_MILESTONE_PAID', '/loyalty'],
    ['REFERRAL_REWARD_REVOKED', '/loyalty'],
    ['CASHBACK_PAID', '/wallet'],
    ['STOREFRONT_TRENDING_PRODUCTS', '/storefront'],
    ['DEALER_BONUS_PAID', '/dealer'],
    ['FLASH_STARTING', '/'],
  ])('%s → %s', (code, path) => {
    expect(to(code)).toBe(path);
  });

  it('nhóm mua chung hết hạn → trang sản phẩm (mua giá thường hoặc mở nhóm mới); thành công/thiếu slug → trang Mua chung', () => {
    expect(to('GROUP_BUY_FAILED', { product: 'Nước rửa chén', product_slug: 'nuoc-rua-chen' })).toBe('/product/nuoc-rua-chen');
    expect(to('GROUP_BUY_FAILED', { product: 'X' })).toBe('/group-buy');
    expect(to('GROUP_BUY_SUCCESS', { discount: '15.000' })).toBe('/group-buy');
  });

  it('nhóm mua chung thành công có product_slug → "Dùng mã, mua ngay" mở sản phẩm', () => {
    expect(notificationAction('GROUP_BUY_SUCCESS', { discount: '15.000', product_slug: 'nuoc-rua-chen' })).toEqual({ kind: 'link', label: 'Dùng mã, mua ngay', to: '/product/nuoc-rua-chen' });
  });

  it('khách chưa có gói (Mini App không có lối tạo gói): tin SUBSCRIPTION_* không có nút dẫn về danh sách đơn Tất cả', () => {
    flags.subscriptions = false;
    expect(notificationAction('SUBSCRIPTION_PAUSED', undefined)).toBeNull();
    expect(notificationAction('SUBSCRIPTION_PAUSED', undefined, { hasSubscription: false })).toBeNull();
  });

  it('khách đã có gói (đặt trên web): tin SUBSCRIPTION_* có nút "Xem gói" mở tab Định kỳ', () => {
    flags.subscriptions = false;
    expect(notificationAction('SUBSCRIPTION_PAUSED', undefined, { hasSubscription: true })).toEqual({ kind: 'link', label: 'Xem gói', to: '/orders?tab=subscriptions' });
  });

  it('tin mang route tới trang Mua xoay vòng đã ẩn: không có nút; route khác giữ nguyên', () => {
    flags.subscriptions = false;
    for (const route of ['/subscriptions', '/subscriptions?utm_source=zns', '/browse?filter=subscription']) {
      expect(notificationAction('PROMO_MOI', { route }), route).toBeNull();
    }
    expect(notificationAction('PROMO_MOI', { route: '/browse?category=giat' })).toMatchObject({ to: '/browse?category=giat' });
  });

  it('bật lại định kỳ ở Mini App: tin SUBSCRIPTION_* luôn có nút Xem gói', () => {
    flags.subscriptions = true;
    try {
      expect(to('SUBSCRIPTION_PAUSED')).toBe('/orders?tab=subscriptions');
    } finally {
      flags.subscriptions = false;
    }
  });

  it('người thắng sự kiện cộng đồng → Cộng đồng', () => {
    expect(to('COMMUNITY_EVENT_WINNER', { title: 'Thi khoe vườn', reward: '' })).toBe('/feed');
  });

  it('FLASH có slug → sản phẩm; REORDER_REMINDER → luồng mua lại', () => {
    expect(to('FLASH_STARTING', { product_slug: 'a b' })).toBe('/product/a%20b');
    expect(notificationAction('REORDER_REMINDER', { product: 'X' })?.kind).toBe('reorder');
  });

  it('data.route nội bộ được dùng; URL ngoài/"//" bị bỏ qua; OPS_* không có nút', () => {
    expect(to('SOMETHING_NEW', { route: '/academy' })).toBe('/academy');
    expect(to('SOMETHING_NEW', { route: '//evil.com' })).toBeNull();
    expect(to('SOMETHING_NEW', { route: 'https://evil.com' })).toBeNull();
    expect(to('OPS_GOMDON_ALERT', { order_code: 'T1', route: '/admin' })).toBeNull();
  });

  it('tin chỉ gửi cho admin (đại lý báo chuyển khoản, yêu cầu nhận thưởng mới) không dẫn sang trang Đại lý của khách', () => {
    expect(to('DEALER_CREDIT_PAYMENT_REPORTED', { dealer: 'A', amount: '1.000' })).toBeNull();
    expect(to('DEALER_REWARD_CLAIM_NEW', { dealer: 'A' })).toBeNull();
    expect(to('DEALER_REWARD_CLAIM_APPROVED', {})).toBe('/dealer');
  });

  it('đổi rác: theo tiền tố, id lấy từ nội dung (§11.6)', () => {
    expect(to('WASTE_POINTS_CREDITED', { request_id: 'req-1' })).toBe('/recycle/done/req-1');
    expect(to('WASTE_GIFT_CANCELLED', { redemption_id: 'red-1' })).toBe('/rewards/mine');
    expect(to('WASTE_GIFT_EXPIRED', { redemption_id: 'red-1' })).toBe('/rewards/mine');
    expect(to('WASTE_PERK_REVIEWED', { point_id: 'pt-1' })).toBe('/recycle/desk');
    for (const code of ['WASTE_PARCEL_RECEIVED', 'WASTE_REQUEST_REJECTED', 'WASTE_REQUEST_EXPIRED', 'WASTE_PICKUP_STARTED', 'WASTE_PICKUP_CANCELLED', 'WASTE_POINTS_REVERSED']) {
      expect(to(code, { request_id: 'r/2' })).toBe('/recycle/r/r%2F2');
    }
    expect(to('WASTE_SHIP_LOCKED', {})).toBe('/recycle');
    expect(to('WASTE_POINTS_CREDITED', {})).toBe('/recycle');
    expect(to('REFILL_RETURN_CREDITED', {})).toBe('/recycle');
  });
  it('tin thu kèm đơn có order_code vẫn mở yêu cầu, không mở đơn', () => {
    expect(to('WASTE_PICKUP_STARTED', { request_id: 'req-3', order_code: 'TUBU1' })).toBe('/recycle/r/req-3');
  });
});

describe('notificationMeta — Đổi rác lấy quà', () => {
  it('mọi mã WASTE có nhãn riêng thay vì "Thông báo"', () => {
    expect(notificationMeta('WASTE_POINTS_CREDITED').title).toBe('Đổi rác lấy quà');
    expect(notificationMeta('WASTE_GIFT_CANCELLED').title).toBe('Đổi rác lấy quà');
  });
});

describe('SUPPORT_CHAT_REPLY (Tubu Tree trả lời trong chat)', () => {
  it('có nhãn riêng và nút mở /chat', () => {
    expect(notificationMeta('SUPPORT_CHAT_REPLY').title).toBe('Tubu Tree trả lời bạn');
    expect(notificationAction('SUPPORT_CHAT_REPLY', { preview: 'Dạ vâng', route: '/chat' })).toMatchObject({ kind: 'link', to: '/chat' });
  });
});

describe('E-4: tin cho chủ gian hàng không mở đơn người mua', () => {
  it.each(['MERCHANT_ORDER_NEW', 'MERCHANT_ORDER_OVERDUE', 'MERCHANT_ORDER_CANCELLED', 'MERCHANT_RETURN_REQUESTED', 'MERCHANT_RETURN_APPROVED'])(
    '%s có order_code → không nút (Mini App không có Cổng người bán), tiêu đề "Gian hàng đối tác"',
    (code) => {
      expect(notificationAction(code, { order_code: 'TB1' })).toBeNull();
      expect(notificationOrderLink(code, 'TB1')).toBe(false);
      expect(notificationMeta(code).title).toBe('Gian hàng đối tác');
    },
  );

  it('tin huỷ đơn của người bán gửi cho khách vẫn mở /order/TB1', () => {
    expect(notificationAction('MERCHANT_ORDER_CANCELLED_BY_SELLER', { order_code: 'TB1' })).toEqual({ kind: 'link', label: 'Xem chi tiết đơn hàng', to: '/order/TB1' });
    expect(notificationMeta('MERCHANT_ORDER_CANCELLED_BY_SELLER').title).toBe('Cập nhật đơn hàng');
  });

  it('chi tiết tin của chủ gian hàng có câu chỉ dẫn sang web (không link); tin khác không có', () => {
    expect(notificationNote('MERCHANT_ORDER_NEW')).toBe('Mở trang Đối tác trên web Tubu Tree để xử lý đơn.');
    expect(notificationNote('ORDER_CONFIRMED')).toBeNull();
    expect(notificationNote('MERCHANT_ORDER_CANCELLED_BY_SELLER')).toBeNull();
  });
});

describe('E-5: hoa hồng, hạng, điểm sàn, gian hàng có nút và tiêu đề đúng', () => {
  const act = (code: string) => {
    const a = notificationAction(code, undefined);
    return a?.kind === 'link' ? [a.label, a.to] : null;
  };
  it.each([
    ['COMMISSION_WALLET_CREDITED', ['Xem Ví Tubu', '/wallet']],
    ['COMMISSION_PAYOUT_PAID', ['Xem Ví Tubu', '/wallet']],
    ['COMMISSION_NEW', ['Xem hoa hồng', '/affiliate?tab=commission']],
    ['TIER_DROP_NOTICE', ['Xem cách giữ hạng', '/loyalty']],
    ['EXTERNAL_POINTS_CREDITED', ['Dùng điểm mua hàng', '/browse']],
    ['CHAT_ORDER_POINTS_LINKED', ['Xem Điểm Xanh', '/loyalty']],
    ['STOREFRONT_APPROVED', ['Chia sẻ gian hàng', '/storefront']],
    ['STOREFRONT_REINSTATED', ['Chia sẻ gian hàng', '/storefront']],
    ['STOREFRONT_TAKEN_DOWN', ['Xem gian hàng', '/storefront']],
    ['STOREFRONT_TRENDING_PRODUCTS', ['Thêm vào gian hàng', '/storefront']],
  ])('%s → %j', (code, expected) => {
    expect(act(code)).toEqual(expected);
  });

  it.each([
    ['TIER_DROP_NOTICE', 'Hạng thành viên'],
    ['EXTERNAL_POINTS_VOIDED', 'Điểm Xanh'],
    ['EXTERNAL_POINTS_CREDITED', 'Điểm Xanh đã cộng, dùng ngay'],
    ['CHAT_ORDER_POINTS_CREDITED', 'Điểm Xanh'],
    ['COMMISSION_REVERSED', 'Hoa hồng CTV'],
  ])('%s → tiêu đề %s', (code, title) => {
    expect(notificationMeta(code).title).toBe(title);
  });
});

describe('E-87: tiêu đề đúng loại, không còn "Thông báo" chung', () => {
  it.each([
    ['REFUND_WALLET_CREDITED', 'Hoàn tiền đơn hàng'],
    ['WINBACK_VOUCHER', 'Ưu đãi cho bạn'],
    ['GAME_TREE_THIRSTY', 'Vườn Xanh'],
    ['CART_ABANDONED', 'Giỏ hàng của bạn'],
    ['PRICE_DROP_ALERT', 'Giảm giá'],
    ['GROUP_BUY_SUCCESS', 'Mua chung'],
    ['REVIEW_REQUEST', 'Mời đánh giá'],
    ['SUBSCRIPTION_PAUSED', 'Đơn định kỳ'],
    ['COMMUNITY_BEST_ANSWER', 'Cộng đồng'],
  ])('%s → %s', (code, title) => {
    expect(notificationMeta(code).title).toBe(title);
  });
});

describe('E-32: tin mời đánh giá mở thẳng form đánh giá', () => {
  it('có product_slug và order_id → "Viết đánh giá" tới trang sản phẩm kèm state { reviewOrderId }', () => {
    expect(notificationAction('REVIEW_REQUEST', { order_code: 'TB1', order_id: 'o1', product_slug: 'sua-tam' })).toEqual({
      kind: 'link',
      label: 'Viết đánh giá',
      to: '/product/sua-tam',
      state: { reviewOrderId: 'o1' },
    });
  });

  it('tin cũ thiếu order_id → "Viết đánh giá" tới chi tiết đơn', () => {
    expect(notificationAction('REVIEW_REQUEST', { order_code: 'TB1', product_slug: 'sua-tam' })).toEqual({ kind: 'link', label: 'Viết đánh giá', to: '/order/TB1' });
  });
});

describe('E-90: cảnh báo cầu nối Zalo ở Mini App', () => {
  it('giữ không nút', () => {
    expect(notificationAction('OPS_ZALO_BRIDGE_DOWN', {})).toBeNull();
    expect(notificationAction('OPS_ZALO_BRIDGE_ALERT', {})).toBeNull();
  });
});
