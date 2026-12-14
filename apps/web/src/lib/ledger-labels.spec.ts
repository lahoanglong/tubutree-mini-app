import { describe, expect, it } from 'vitest';
import { pointsDebtAmount, pointsReasonDetail, pointsReasonLabel, walletTxLabel, walletTxTitle } from './ledger-labels';

describe('pointsReasonLabel — sổ Điểm Xanh luôn đọc được bằng tiếng Việt', () => {
  it.each([
    ['ORDER_DELIVERED:TB1', 'Tích điểm từ đơn hàng'],
    ['ORDER_REDEEM:TB1', 'Dùng điểm khi thanh toán'],
    ['ORDER_REVERSED:TB1', 'Thu hồi điểm của đơn trả hàng'],
    ['ORDER_REFUND_POINTS:TB1', 'Hoàn lại điểm đã dùng'],
    ['DAILY_CHECKIN:2026-10-14', 'Điểm danh hằng ngày'],
    ['POINTS_EXPIRED:2026-09', 'Điểm hết hạn'],
    ['REFERRAL_REVOKE:abc', 'Thu hồi toàn bộ thưởng giới thiệu'],
    ['REFERRAL_REWARD:abc', 'Thưởng giới thiệu bạn bè'],
    ['REVIEW:p1', 'Đánh giá sản phẩm'],
  ])('%s → %s', (reason, label) => {
    expect(pointsReasonLabel(reason)).toBe(label);
  });

  it('mã lạ không lộ ra màn hình', () => {
    expect(pointsReasonLabel('SOMETHING_NEW:1')).toBe('Điều chỉnh Điểm Xanh');
  });
});

/**
 * Mọi `reason` mà API ghi vào points_transactions (R5-ADMIN-4). Nguồn: loyalty.service (ORDER_DELIVERED, ORDER_REVERSED,
 * ORDER_REFUND_POINTS, LOYALTY_REDEEM_VOUCHER, DAILY_CHECKIN, POS_OFFLINE_ORDER), loyalty-expiry.service (POINTS_EXPIRED),
 * checkout.service (ORDER_REDEEM, ORDER_REDEEM_CONVERTED, ORDER_REDEEM_MARKETPLACE), order-reversal.service (ORDER_REFUND_*, RETURN_*),
 * wallet/referral-reward + reward-points.service (REFERRAL_*), feed/community-reward.service (COMMUNITY_*),
 * storefront-quest.service, affiliate.service (CTV_MILESTONE), game.service (GAME_*, MISSION), season-pass.service,
 * reviews.service (REVIEW, REVIEW_DELETE, REVIEW_RETURN, REVIEW_PHOTO), waste-exchange (RECYCLE, RECYCLE_REVERSED), gift redemptions (GIFT_REDEEM, GIFT_REFUND), goodwill-credit (GOODWILL), external-points (PANCAKE_CHAT_ORDER, MARKETPLACE_ORDER và hai mã _REVERSED), migration pd3_xu_to_points (XU_TO_POINTS), auth.service gộp phiên (tiền tố MERGED:<id>:).
 * Thêm mã mới ở API thì thêm một dòng ở đây và ở ledger-labels.ts (và account-api.ts của miniapp).
 */
const API_REASONS: ReadonlyArray<readonly [reason: string, label: string, detail: string]> = [
  ['ORDER_DELIVERED:TUBU2026101546241', 'Tích điểm từ đơn hàng', 'Tích điểm từ đơn hàng · TUBU2026101546241'],
  ['ORDER_REVERSED:TUBU2026101546241', 'Thu hồi điểm của đơn trả hàng', 'Thu hồi điểm của đơn trả hàng · TUBU2026101546241'],
  ['ORDER_REFUND_POINTS:TUBU2026101546241', 'Hoàn lại điểm đã dùng', 'Hoàn lại điểm đã dùng · TUBU2026101546241'],
  ['ORDER_REFUND_CONVERTED:TUBU2026101546241', 'Hoàn điểm đơn huỷ/trả', 'Hoàn điểm đơn huỷ/trả · TUBU2026101546241'],
  ['ORDER_REFUND_XU:TUBU2026101546241', 'Hoàn điểm đơn huỷ/trả', 'Hoàn điểm đơn huỷ/trả · TUBU2026101546241'],
  ['ORDER_REDEEM:TUBU2026101546241', 'Dùng điểm khi thanh toán', 'Dùng điểm khi thanh toán · TUBU2026101546241'],
  ['ORDER_REDEEM_CONVERTED:TUBU2026101546241', 'Dùng điểm khi thanh toán', 'Dùng điểm khi thanh toán · TUBU2026101546241'],
  ['ORDER_REDEEM_MARKETPLACE:TUBU2026101546241', 'Dùng điểm khi thanh toán', 'Dùng điểm khi thanh toán · TUBU2026101546241'],
  ['ORDER_REFUND_MARKETPLACE:TUBU2026101546241', 'Hoàn điểm đơn huỷ/trả', 'Hoàn điểm đơn huỷ/trả · TUBU2026101546241'],
  ['RETURN_REVERSED:TUBU2026101538731', 'Thu hồi điểm của đơn trả hàng', 'Thu hồi điểm của đơn trả hàng · TUBU2026101538731'],
  ['REFILL_SWAP_REVERSED:TUBU2026101538731', 'Thu hồi điểm của đơn trả hàng', 'Thu hồi điểm của đơn trả hàng · TUBU2026101538731'],
  ['RETURN_REFUND_POINTS:TUBU2026101538731', 'Hoàn lại điểm đã dùng (trả hàng)', 'Hoàn lại điểm đã dùng (trả hàng) · TUBU2026101538731'],
  ['RETURN_REFUND_CONVERTED:TUBU2026101538731', 'Hoàn lại điểm đã dùng (trả hàng)', 'Hoàn lại điểm đã dùng (trả hàng) · TUBU2026101538731'],
  ['RETURN_REFUND_MARKETPLACE:TUBU2026101538731', 'Hoàn lại điểm đã dùng (trả hàng)', 'Hoàn lại điểm đã dùng (trả hàng) · TUBU2026101538731'],
  ['LOYALTY_REDEEM_VOUCHER:reward-discount-50k', 'Đổi điểm lấy mã giảm giá', 'Đổi điểm lấy mã giảm giá'],
  ['DAILY_CHECKIN:DAY_3', 'Điểm danh hằng ngày', 'Điểm danh hằng ngày · ngày 3'],
  ['POS_OFFLINE_ORDER:rcpt-77', 'Tích điểm mua tại cửa hàng', 'Tích điểm mua tại cửa hàng'],
  ['POINTS_EXPIRED', 'Điểm hết hạn', 'Điểm hết hạn'],
  ['XU_TO_POINTS:123456', 'Chuyển từ xu cũ sang Điểm Xanh', 'Chuyển từ xu cũ sang Điểm Xanh'],
  ['REFERRAL_ORDER2:u1', 'Thưởng giới thiệu bạn bè', 'Thưởng giới thiệu bạn bè'],
  ['REFERRAL_MILESTONE:u1:3', 'Thưởng mốc giới thiệu', 'Thưởng mốc giới thiệu'],
  ['REFERRAL_MILESTONE:u1:3#1', 'Thưởng mốc giới thiệu', 'Thưởng mốc giới thiệu'],
  ['REFERRAL_ORDER2_REVOKE:u1', 'Thu hồi toàn bộ thưởng giới thiệu', 'Thu hồi toàn bộ thưởng giới thiệu'],
  ['REFERRAL_ORDER2_PARTIAL_REVOKE:u1:req1', 'Thu hồi một phần thưởng giới thiệu', 'Thu hồi một phần thưởng giới thiệu'],
  ['REFERRAL_MILESTONE_REVOKE:u1:3#1', 'Thu hồi thưởng mốc giới thiệu', 'Thu hồi thưởng mốc giới thiệu'],
  ['REFERRAL_ORDER2_DEBT:u1', 'Ghi nợ thu hồi thưởng giới thiệu', 'Ghi nợ thu hồi thưởng giới thiệu'],
  ['REFERRAL_ORDER2_DEBT:u1:9', 'Ghi nợ thu hồi thưởng giới thiệu', 'Ghi nợ thu hồi thưởng giới thiệu · nợ 9 điểm'],
  ['REFERRAL_ORDER2_PARTIAL_DEBT:u1:req1:11', 'Ghi nợ thu hồi thưởng giới thiệu', 'Ghi nợ thu hồi thưởng giới thiệu · nợ 11 điểm'],
  ['REFERRAL_MILESTONE_DEBT:u1:3#1:12', 'Ghi nợ thu hồi thưởng giới thiệu', 'Ghi nợ thu hồi thưởng giới thiệu · nợ 12 điểm'],
  // Gộp phiên khách tự mời thu hồi thưởng đơn đầu (referral/first-order-reward.ts revokeFirstOrderRewardOnMerge).
  ['REFERRAL_FIRST_ORDER_REFERRER:u1', 'Thưởng giới thiệu bạn bè', 'Thưởng giới thiệu bạn bè'],
  ['REFERRAL_FIRST_ORDER_REVOKE:REFERRER:u1', 'Thu hồi toàn bộ thưởng giới thiệu', 'Thu hồi toàn bộ thưởng giới thiệu'],
  ['REFERRAL_FIRST_ORDER_DEBT:REFEREE:u1:50', 'Ghi nợ thu hồi thưởng giới thiệu', 'Ghi nợ thu hồi thưởng giới thiệu · nợ 50 điểm'],
  ['AFFILIATE_MILESTONE_REVOKE:c1:1', 'Thu hồi thưởng mốc doanh số CTV', 'Thu hồi thưởng mốc doanh số CTV'],
  ['AFFILIATE_MILESTONE_DEBT:c1:1:40000', 'Ghi nợ thu hồi thưởng mốc doanh số CTV', 'Ghi nợ thu hồi thưởng mốc doanh số CTV · nợ 40000 điểm'],
  ['COMMUNITY_POST:p1', 'Thưởng cộng đồng', 'Thưởng cộng đồng'],
  ['COMMUNITY_ANSWER:c1', 'Thưởng cộng đồng', 'Thưởng cộng đồng'],
  ['COMMUNITY_BEST:p1', 'Thưởng cộng đồng', 'Thưởng cộng đồng'],
  ['COMMUNITY_EVENT_WIN:e1:u1', 'Thưởng cộng đồng', 'Thưởng cộng đồng'],
  ['STOREFRONT_QUEST:PROFILE', 'Thưởng nhiệm vụ gian hàng', 'Thưởng nhiệm vụ gian hàng'],
  ['CTV_MILESTONE:m1:2026-10', 'Thưởng mốc doanh số CTV', 'Thưởng mốc doanh số CTV'],
  ['GAME_BUY_TREE:TUBU-ABC', 'Góp quỹ trồng cây', 'Góp quỹ trồng cây'],
  ['GAME_SPIN_COST', 'Quay vòng quay may mắn', 'Quay vòng quay may mắn'],
  ['GAME_SPIN_WIN:p1', 'Phần thưởng Vườn Xanh', 'Phần thưởng Vườn Xanh'],
  ['SEASONPASS:s1:3:FREE', 'Phần thưởng Vườn Xanh', 'Phần thưởng Vườn Xanh'],
  ['MISSION:WATER_5:2026-10-15', 'Thưởng nhiệm vụ Vườn Xanh', 'Thưởng nhiệm vụ Vườn Xanh'],
  ['REVIEW:ca-phe', 'Đánh giá sản phẩm', 'Đánh giá sản phẩm'],
  ['REVIEW_DELETE:prod1', 'Thu hồi điểm đánh giá đã xoá', 'Thu hồi điểm đánh giá đã xoá'],
  ['REVIEW_RETURN:r1', 'Thu hồi điểm đánh giá (trả hàng)', 'Thu hồi điểm đánh giá (trả hàng)'],
  // Góc Sống Xanh: thưởng lúc admin duyệt đánh giá ảnh, khoá theo id dòng đơn (không phải mã khách đọc được nên không in).
  ['REVIEW_PHOTO:li1', 'Đánh giá sản phẩm', 'Đánh giá sản phẩm'],
  ['RECYCLE:TR-7K3M9Q', 'Đổi rác lấy quà', 'Đổi rác lấy quà'],
  ['RECYCLE_REVERSED:TR-7K3M9Q', 'Thu hồi điểm đổi rác', 'Thu hồi điểm đổi rác'],
  ['PANCAKE_CHAT_ORDER:1234567', 'Tích điểm đơn đặt qua tư vấn viên', 'Tích điểm đơn đặt qua tư vấn viên'],
  ['PANCAKE_CHAT_ORDER_REVERSED:1234567', 'Thu hồi điểm đơn đặt qua tư vấn viên', 'Thu hồi điểm đơn đặt qua tư vấn viên'],
  ['MARKETPLACE_ORDER:2610A1B2C3', 'Tích điểm đơn mua trên sàn', 'Tích điểm đơn mua trên sàn'],
  ['MARKETPLACE_ORDER_REVERSED:2610A1B2C3', 'Thu hồi điểm đơn mua trên sàn', 'Thu hồi điểm đơn mua trên sàn'],
  ['GIFT_REDEEM:gr1', 'Đổi điểm lấy quà', 'Đổi điểm lấy quà'],
  ['GIFT_REFUND:gr1', 'Hoàn điểm quà', 'Hoàn điểm quà'],
  ['GOODWILL', 'Quà tặng từ Tubu Tree', 'Quà tặng từ Tubu Tree'],
  ['GOODWILL:TUBU2026101546241', 'Quà tặng từ Tubu Tree', 'Quà tặng từ Tubu Tree · TUBU2026101546241'],
];
const FALLBACK = 'Điều chỉnh Điểm Xanh';

describe('mọi mã reason API ghi vào sổ Điểm Xanh đều có nhãn tiếng Việt (R5-ADMIN-4)', () => {
  it.each(API_REASONS)('%s → %s', (reason, label, detail) => {
    expect(pointsReasonLabel(reason)).toBe(label);
    expect(pointsReasonDetail(reason)).toBe(detail);
  });

  it('không mã nào của API rơi về nhãn chung, và không nhãn nào còn chữ hoa kỹ thuật dạng MÃ_MÃ', () => {
    for (const [reason, label, detail] of API_REASONS) {
      expect(pointsReasonLabel(reason)).not.toBe(FALLBACK);
      expect(`${label}${detail}`).not.toMatch(/[A-Z]{3,}_[A-Z]/);
    }
  });

  it('mã chỉ có dòng ngày điểm danh nhưng DAY_ lạ vẫn đọc được', () => {
    expect(pointsReasonDetail('DAILY_CHECKIN:DAY_x')).toBe('Điểm danh hằng ngày');
    expect(pointsReasonDetail('DAILY_CHECKIN')).toBe('Điểm danh hằng ngày');
  });

  it('dòng sổ của khách vãng lai gộp vào tài khoản chính (tiền tố MERGED:<id>:) vẫn đọc được', () => {
    expect(pointsReasonLabel('MERGED:guest-1:STOREFRONT_QUEST:PROFILE')).toBe('Thưởng nhiệm vụ gian hàng');
    expect(pointsReasonDetail('MERGED:guest-1:ORDER_DELIVERED:TUBU1')).toBe('Tích điểm từ đơn hàng · TUBU1');
  });

  it('mã lạ hoặc rỗng: nhãn chung, không lộ mã, không kèm tham chiếu', () => {
    expect(pointsReasonLabel('SOMETHING_NEW:1')).toBe(FALLBACK);
    expect(pointsReasonDetail('SOMETHING_NEW:TUBU1')).toBe(FALLBACK);
    expect(pointsReasonDetail('')).toBe(FALLBACK);
    expect(pointsReasonDetail('ORDER_DELIVERED')).toBe('Tích điểm từ đơn hàng');
  });

  it('phần tham chiếu không giống mã đơn thì bị bỏ (không in rác ra màn hình)', () => {
    expect(pointsReasonDetail('ORDER_DELIVERED:<script>x</script>')).toBe('Tích điểm từ đơn hàng');
    expect(pointsReasonDetail(`ORDER_DELIVERED:${'A'.repeat(80)}`)).toBe('Tích điểm từ đơn hàng');
  });
});

describe('R6-ADMIN-1 — mỗi loại dòng giới thiệu một nhãn riêng, nợ hiện số điểm', () => {
  it('thưởng đơn, thưởng mốc và ba kiểu thu hồi không trùng nhãn', () => {
    const labels = [
      'REFERRAL_ORDER2:u1',
      'REFERRAL_MILESTONE:u1:3',
      'REFERRAL_ORDER2_REVOKE:u1',
      'REFERRAL_ORDER2_PARTIAL_REVOKE:u1:r1',
      'REFERRAL_MILESTONE_REVOKE:u1:3#0',
      'REFERRAL_ORDER2_PARTIAL_DEBT:u1:r1:11',
    ].map(pointsReasonLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('số nợ lấy từ đoạn cuối reason, không phải dòng khác', () => {
    expect(pointsDebtAmount('REFERRAL_ORDER2_PARTIAL_DEBT:u1:req1:50')).toBe(50);
    expect(pointsDebtAmount('REFERRAL_ORDER2_DEBT:u1')).toBeNull();
    expect(pointsDebtAmount('REFERRAL_ORDER2_REVOKE:u1:5')).toBeNull();
    expect(pointsDebtAmount('MERGED:g1:REFERRAL_MILESTONE_DEBT:u1:3#0:7')).toBe(7);
    expect(pointsDebtAmount('AFFILIATE_MILESTONE_DEBT:c1:2:40000')).toBe(40000);
    expect(pointsDebtAmount('AFFILIATE_MILESTONE_REVOKE:c1:2')).toBeNull();
  });
});

describe('R6-BUYER-13 — tiêu đề sao kê Ví theo nguồn khoản hoàn', () => {
  it.each([
    [{ type: 'ORDER_REFUND', reason: 'Hoàn tiền trả hàng đơn TUBU1' }, 'Hoàn tiền trả hàng'],
    [{ type: 'ORDER_REFUND', reason: 'Hoàn tiền đơn TUBU1' }, 'Hoàn tiền đơn hàng'],
    [{ type: 'ORDER_REFUND', reason: null }, 'Hoàn tiền đơn hàng'],
    [{ type: 'ORDER_PAY', reason: 'Thanh toán đơn TUBU1' }, 'Thanh toán đơn'],
    [{ type: 'WITHDRAW', reason: null }, 'Rút về ngân hàng'],
    [{ type: 'NEW_TYPE', reason: null }, 'Biến động ví'],
  ])('%j → %s', (tx, title) => {
    expect(walletTxTitle(tx)).toBe(title);
  });
});

describe('walletTxLabel', () => {
  it('nhãn theo loại biến động, loại chưa biết vẫn hiện được', () => {
    expect(walletTxLabel('ORDER_PAY')).toBe('Thanh toán đơn hàng');
    expect(walletTxLabel('ORDER_REFUND')).toBe('Hoàn tiền đơn hàng');
    expect(walletTxLabel('WASTE_FEE_PAY')).toBe('Trả phí lấy tận nơi');
    expect(walletTxLabel('WASTE_FEE_REFUND')).toBe('Hoàn phí lấy tận nơi');
    expect(walletTxLabel('WITHDRAW')).toBe('Rút về ngân hàng');
    expect(walletTxLabel('PIT_REFUND')).toBe('Hoàn thuế TNCN giữ dư');
    expect(walletTxLabel('COMMISSION_REVERSAL')).toBe('Thu hồi hoa hồng');
    expect(walletTxLabel('BRAND_NEW_TYPE')).toBe('Biến động ví');
  });
});

describe('Đổi rác lấy quà — nhãn sổ Điểm Xanh (10.4)', () => {
  const NEW_LABELS: ReadonlyArray<readonly [string, string]> = [
    ['RECYCLE:TR-7K3M9Q', 'Đổi rác lấy quà'],
    ['RECYCLE_REVERSED:TR-7K3M9Q', 'Thu hồi điểm đổi rác'],
    ['GIFT_REDEEM:gr1', 'Đổi điểm lấy quà'],
    ['GIFT_REFUND:gr1', 'Hoàn điểm quà'],
  ];

  it('phí shipper thu gom tận nhà: trừ và hoàn đều kèm mã phiếu, cả khi phiên khách đã gộp', () => {
    expect(pointsReasonLabel('WASTE_PICKUP_FEE:TR-8K2M9')).toBe('Trừ phí shipper thu gom · TR-8K2M9');
    expect(pointsReasonLabel('WASTE_PICKUP_FEE_REFUND:TR-8K2M9')).toBe('Hoàn điểm phí shipper · TR-8K2M9');
    expect(pointsReasonLabel('MERGED:guest-1:WASTE_PICKUP_FEE:TR-8K2M9')).toBe('Trừ phí shipper thu gom · TR-8K2M9');
    expect(pointsReasonDetail('WASTE_PICKUP_FEE_REFUND:TR-8K2M9')).toBe('Hoàn điểm phí shipper · TR-8K2M9');
    expect(pointsReasonLabel('WASTE_PICKUP_FEE:<script>')).toBe('Trừ phí shipper thu gom');
  });

  it('bốn tiền tố mới đúng nhãn, mã đổi mã giảm giá giữ nguyên', () => {
    for (const [reason, label] of NEW_LABELS) expect(pointsReasonLabel(reason)).toBe(label);
    expect(pointsReasonLabel('LOYALTY_REDEEM_VOUCHER:reward-discount-50k')).toBe('Đổi điểm lấy mã giảm giá');
    expect(pointsReasonLabel('WASTE_UNKNOWN:1')).toBe('Điều chỉnh Điểm Xanh');
  });

  it('nhãn mới không có chữ xu hay voucher', () => {
    for (const [, label] of NEW_LABELS) expect(label).not.toMatch(/(^|\s)xu(\s|$)|voucher/i);
  });
});
