import { describe, it, expect } from 'vitest';
import { FEATURE_FLAGS } from './admin-feature-flags';

/**
 * W266: cờ mới phải TẮT mặc định. Hai lớp chặn:
 * 1) `RELEASE_5_TO_8_FLAGS`: cờ thêm từ release #5 đến #8, mỗi cờ phải có `fallback: false` (khách không thấy gì cho tới khi chủ bật).
 * 2) `DEFAULT_ON_ALLOWLIST`: MỌI cờ có `fallback: true` phải nằm ở đây kèm lý do. Ai thêm cờ mặc định BẬT mà không ghi lý do thì spec đỏ.
 *    Cờ cũ đã bật sẵn từ trước được ghi nguyên trạng; muốn thêm dòng mới phải viết lý do rõ (không để trống).
 * Bản API tương ứng (mặc định trong mã + seed) ở apps/api/src/modules/system-config/new-flags-default-off.spec.ts.
 */
export const RELEASE_5_TO_8_FLAGS: readonly string[] = [
  'articles.auto_draft_enabled',
  'articles.places_enabled',
  'admin.campaign_alert_enabled',
  'admin.review_funnel_enabled',
  'articles.quality_gate_enabled',
  'brands.follow_digest_enabled',
  'cart.share_enabled',
  'cart.waiting_card_enabled',
  'checkout.bank_transfer_paused',
  'catalog.qa_enabled',
  'catalog.hygiene_scan_enabled',
  'catalog.merchant_feed_enabled',
  'catalog.qa_customer_answers_enabled',
  'config.cross_process_invalidate_enabled',
  'catalog.restock_guest_enabled',
  'catalog.viewed_price_notice_enabled',
  'referral.guest_invite_enabled',
  'referral.order2_guard_enabled',
  'loyalty.scan_shop_shelf_enabled',
  'ops.page_freeze_alert_enabled',
  'reviews.guest_order_enabled',
  'reviews.helpful_enabled',
  'reviews.reminder_card_enabled',
  'reviews.post_delivery_loop_enabled',
  'reviews.shop_reply_bulk_enabled',
  'reviews.shop_reply_enabled',
  'reviews.upload_signed_enabled',
  'reviews.upload_signed_required',
  'subscriptions.box_enabled',
  'web.guest_cart_reminder_enabled',
  'web.guest_order_cancel_enabled',
  'web.guest_reorder_enabled',
  'wishlist.saved_price_enabled',
];

export const DEFAULT_ON_ALLOWLIST: Readonly<Record<string, string>> = {
  'loyalty.goodwill_oa_enabled': 'Cờ cũ (trước release #5): tin Zalo OA khi tặng thiện chí; chỉ gửi khi khách đã nhắn OA trong 48 giờ, tin trong app luôn gửi.',
  'storefront.require_approval': 'Cờ cũ (trước release #5): MẶC ĐỊNH AN TOÀN, bật nghĩa là gian hàng CTV mới phải được admin duyệt mới hiện với khách.',
  'community.public_preview': 'Cờ cũ (trước release #5): khách chưa đăng nhập xem thử tối đa 5 bài Cộng đồng, mở sẵn từ lúc ra mắt.',
  'miniapp.hide_restricted_products': 'Cờ cũ (trước release #5): MẶC ĐỊNH AN TOÀN theo yêu cầu duyệt của Zalo, Mini App ẩn nhóm sản phẩm Zalo đòi hồ sơ riêng.',
  'ops.external_claims_daily_reminder_enabled': 'R52 (chủ yêu cầu 12/12 "nhớ nhắc admin tích hàng ngày"): chỉ gửi thông báo nội bộ cho admin và CSKH, không chạm khách.',
  'loyalty.marketplace_claim_guest_enabled': 'R62b: lối khách vãng lai ở /quet-ma (gõ SĐT + mã, gửi ảnh đơn) bật sẵn, không có dòng = bật; tắt nhanh bằng false. SĐT khớp đơn thì tự tích như khách đăng nhập; ảnh đơn chờ admin duyệt.',
  'remarketing.cart_abandon_enabled': 'Cờ cũ (trước release #5): nhắc giỏ hàng bỏ dở, đã chạy sẵn trên PROD từ trước.',
};

describe('W266: cờ tính năng mới mặc định TẮT', () => {
  const byKey = new Map(FEATURE_FLAGS.map((f) => [f.key, f]));

  it.each(RELEASE_5_TO_8_FLAGS)('cờ %s của release #5–#8 có công tắc và fallback false', (key) => {
    const flag = byKey.get(key);
    expect(flag, `thiếu cờ ${key} trong FEATURE_FLAGS`).toBeDefined();
    expect(flag!.fallback).toBe(false);
  });

  it('mọi cờ mặc định BẬT đều nằm trong DEFAULT_ON_ALLOWLIST kèm lý do; không có dòng thừa', () => {
    const on = FEATURE_FLAGS.filter((f) => f.fallback === true).map((f) => f.key).sort();
    expect(on, 'cờ mặc định bật mà chưa ghi lý do trong DEFAULT_ON_ALLOWLIST (hoặc cờ đã tắt mà còn dòng thừa)').toEqual(Object.keys(DEFAULT_ON_ALLOWLIST).sort());
    for (const [key, reason] of Object.entries(DEFAULT_ON_ALLOWLIST)) expect(reason.trim().length, `lý do của ${key}`).toBeGreaterThanOrEqual(20);
  });

  it('cờ release #5–#8 không nằm trong DEFAULT_ON_ALLOWLIST (không được bật sẵn bằng đường vòng)', () => {
    for (const key of RELEASE_5_TO_8_FLAGS) expect(Object.keys(DEFAULT_ON_ALLOWLIST)).not.toContain(key);
  });

  it('khoá cờ không trùng nhau, và seo.hide_genuine_claim cùng checkout.trust_strip_enabled đều có mặt (một lần gộp từng làm hai cờ dính thành một)', () => {
    const keys = FEATURE_FLAGS.map((f) => f.key);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i), 'khoá trùng').toEqual([]);
    expect(keys).toContain('seo.hide_genuine_claim');
    expect(keys).toContain('checkout.trust_strip_enabled');
  });
});
