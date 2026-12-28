import { describe, expect, it } from 'vitest';
import {
  MARKETPLACE_CLAIM_COPY,
  MARKETPLACE_CLAIM_WEB_COPY,
  PHONE_CONFIRM_COPY,
  claimChannelLabel,
  claimDetail,
  claimResultDetail,
  claimStateView,
  isPastMilestone,
  marketplaceChannelName,
  retryDoneView,
} from './marketplace-claim-copy';
import { PHONE_FULL_COPY, PHONE_FULL_GUEST_WRONG, phoneFullErrorText, phoneFullGuestErrorText } from './marketplace-photo-claim-copy';
import { EXTERNAL_CLAIM_REJECT_CODES } from './api/external-points';

describe('MARKETPLACE_CLAIM_COPY', () => {
  it('mỗi mã từ chối của API có đúng một câu tiếng Việt cho khách', () => {
    expect(Object.keys(MARKETPLACE_CLAIM_COPY.reject).sort()).toEqual([...EXTERNAL_CLAIM_REJECT_CODES].sort());
    for (const text of Object.values(MARKETPLACE_CLAIM_COPY.reject)) expect(text.trim().length).toBeGreaterThan(10);
  });

  it('điểm chờ cộng dùng số kiểu Việt; kết quả có hay không có tên sàn', () => {
    expect(MARKETPLACE_CLAIM_COPY.resultPoints(1250)).toBe('1.250 Điểm Xanh đang chờ cộng');
    expect(MARKETPLACE_CLAIM_COPY.resultClaimed('Shopee', 'SPX***789')).toBe('Đã ghi nhận đơn Shopee SPX***789');
    expect(MARKETPLACE_CLAIM_COPY.resultClaimed(null, 'SPX***789')).toBe('Đã ghi nhận đơn SPX***789');
  });

  it('API trả mã sàn viết thường: khách thấy tên sàn, không thấy mã', () => {
    expect(MARKETPLACE_CLAIM_COPY.resultClaimed('shopee', 'SPX***789')).toBe('Đã ghi nhận đơn Shopee SPX***789');
    expect(['shopee', 'tiktok', 'lazada', 'san_la', null].map(claimChannelLabel)).toEqual(['Shopee', 'TikTok Shop', 'Lazada', 'Đơn sàn', 'Đơn sàn']);
  });
});

describe('MARKETPLACE_CLAIM_WEB_COPY', () => {
  it('nút đăng nhập đúng chữ PO duyệt', () => {
    expect(MARKETPLACE_CLAIM_WEB_COPY.loginCta).toBe('Đăng nhập để tích điểm');
  });

  it('SĐT tự gõ trên web: không còn câu "CSKH đối chiếu" (W59, khớp SĐT là chờ cộng ngay); vẫn mời xác minh trên Zalo', () => {
    expect('unverifiedNote' in MARKETPLACE_CLAIM_WEB_COPY).toBe(false);
    expect(MARKETPLACE_CLAIM_WEB_COPY.phoneAlt).toContain('xác minh số trên Zalo');
    expect(MARKETPLACE_CLAIM_WEB_COPY.notVerified).toContain('xác minh qua Zalo');
  });

  it('camera trước (W46): hai lối phụ và câu nhắc trong khung đúng chữ đề bài', () => {
    expect(MARKETPLACE_CLAIM_WEB_COPY.photoCta).toBe('Chụp / chọn ảnh');
    expect(MARKETPLACE_CLAIM_WEB_COPY.manualCta).toBe('Nhập mã thủ công');
    expect(MARKETPLACE_CLAIM_WEB_COPY.cameraStart).toBe('Bật camera quét ngay');
    expect(MARKETPLACE_CLAIM_WEB_COPY.viewfinderHint).toBe('Đưa mã vạch/QR trên phiếu giao hàng vào khung');
  });

  it('câu cắt gọn (W46): tối đa 12 từ', () => {
    const words = (t: string) => t.trim().split(/\s+/).length;
    for (const t of [MARKETPLACE_CLAIM_COPY.inputHelp, MARKETPLACE_CLAIM_COPY.scanNoCode, MARKETPLACE_CLAIM_WEB_COPY.notVerified]) {
      expect(words(t)).toBeLessThanOrEqual(12);
    }
  });
});

describe('PHONE_CONFIRM_COPY (W46): xác nhận SĐT người nhận', () => {
  it('chữ đúng đề bài, tên sàn theo channel', () => {
    expect(PHONE_CONFIRM_COPY.title).toBe('Xác nhận SĐT nhận hàng');
    expect(PHONE_FULL_COPY.label(marketplaceChannelName('shopee'))).toBe('Nhập số điện thoại người nhận trên đơn Shopee (đủ 10 số)');
    expect(PHONE_FULL_COPY.label(marketplaceChannelName(null))).toBe('Nhập số điện thoại người nhận trên đơn sàn thương mại điện tử (đủ 10 số)');
    // R52 web + C7 Mini đều nhập đủ 10 số: bảng dùng chung (nằm trong gói Mini) không còn chữ "4 số cuối".
    expect(JSON.stringify(PHONE_CONFIRM_COPY)).not.toContain('4 số');
    expect(PHONE_CONFIRM_COPY.note('Shopee')).toBe(
      'Đây là số người nhận ghi trên đơn Shopee, có thể khác số tài khoản của bạn.',
    );
    expect(PHONE_CONFIRM_COPY.submit).toBe('Xác nhận & Tích điểm');
    expect(PHONE_CONFIRM_COPY.other).toBe('Quét đơn khác');
  });

  it('sàn lạ (không có trong bảng) dùng tên chung, không in nguyên giá trị API', () => {
    expect(marketplaceChannelName('tiki')).toBe('sàn thương mại điện tử');
    expect(marketplaceChannelName(undefined)).toBe('sàn thương mại điện tử');
  });

  it('câu lỗi theo mã: sai kèm lượt còn lại, khoá, lần hỏi đầu không báo lỗi', () => {
    const locked = PHONE_CONFIRM_COPY.locked;
    expect(phoneFullErrorText('PHONE_CONFIRM_REQUIRED', null, locked)).toBeNull();
    expect(phoneFullErrorText('PHONE_CONFIRM_WRONG', 2, locked)).toBe('Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng (còn 2 lượt).');
    expect(phoneFullErrorText('PHONE_CONFIRM_WRONG', null, locked)).toBe(PHONE_FULL_COPY.wrongNoCount);
    expect(phoneFullErrorText('PHONE_CONFIRM_WRONG', 0, locked)).toBe(PHONE_FULL_COPY.wrongNoCount);
    expect(phoneFullErrorText('PHONE_CONFIRM_LOCKED', 0, locked)).toBe(locked);
  });

  it('khách web chưa đăng nhập: sai SĐT báo câu không lộ mã có thật hay không; khoá và lần hỏi đầu như khách đã đăng nhập', () => {
    const locked = PHONE_CONFIRM_COPY.locked;
    expect(phoneFullGuestErrorText('PHONE_CONFIRM_WRONG', 2, locked)).toBe(PHONE_FULL_GUEST_WRONG);
    expect(phoneFullGuestErrorText('PHONE_CONFIRM_LOCKED', 0, locked)).toBe(locked);
    expect(phoneFullGuestErrorText('PHONE_CONFIRM_REQUIRED', null, locked)).toBeNull();
  });
});

describe('claimStateView / claimDetail / claimResultDetail (Mini và web cùng luật)', () => {
  const fmt = (iso: string) => iso.slice(0, 10);
  it('PENDING có mốc là chờ cộng, chưa có mốc là chờ giao; REVERSED, LAPSED có nhãn riêng', () => {
    expect(claimStateView({ state: 'PENDING', expectedCreditAt: '2026-12-01' })).toEqual({ label: 'Chờ cộng điểm', tone: 'info' });
    expect(claimStateView({ state: 'PENDING', expectedCreditAt: null })).toEqual({ label: 'Chờ giao hàng', tone: 'warning' });
    expect(claimStateView({ state: 'HELD_NO_MEMBER', expectedCreditAt: null }).label).toBe('Đang kiểm tra');
    expect(claimStateView({ state: 'REVERSED', expectedCreditAt: null }).label).toBe('Đã thu hồi');
    expect(claimStateView({ state: 'LAPSED', expectedCreditAt: null }).label).toBe('Hết hạn');
    expect(claimStateView({ state: 'VOIDED', expectedCreditAt: null })).toEqual({ label: 'Đã huỷ', tone: 'danger' });
    // W59: REVIEW chỉ vì SĐT không hiện "Đang kiểm tra" mà mời khách tự nhập số điện thoại người nhận.
    expect(claimStateView({ state: 'REVIEW', expectedCreditAt: null, phoneRetry: true })).toEqual({ label: 'Nhập số điện thoại', tone: 'warning' });
    expect(claimStateView({ state: 'REVIEW', expectedCreditAt: null })).toEqual({ label: 'Đang kiểm tra', tone: 'warning' });
  });
  it('dòng phụ: ngày cộng hoặc ngày dự kiến', () => {
    expect(claimDetail({ state: 'CREDITED', creditedAt: '2026-11-05T01:00:00Z', expectedCreditAt: null }, fmt)).toBe('Đã cộng 2026-11-05');
    expect(claimDetail({ state: 'PENDING', creditedAt: null, expectedCreditAt: '2026-12-01T00:00:00Z' }, fmt)).toBe('Dự kiến 2026-12-01');
    expect(claimDetail({ state: 'REVIEW', creditedAt: null, expectedCreditAt: null }, fmt)).toBeNull();
  });
  it('thẻ kết quả: tìm đơn, người khác dùng, kiểm tra, mốc đã qua dùng câu API, chưa giao xong', () => {
    const now = Date.parse('2026-11-27T00:00:00Z');
    const r = { claimId: 'c', channel: 'Shopee', maskedCode: 'SPX***789', points: 10, message: 'Đã cộng rồi' };
    expect(claimResultDetail({ ...r, status: 'SEARCHING', expectedCreditAt: null }, fmt, now)).toBe(MARKETPLACE_CLAIM_COPY.resultSearching);
    expect(claimResultDetail({ ...r, status: 'CLAIMED_BY_OTHER', expectedCreditAt: null }, fmt, now)).toBe(MARKETPLACE_CLAIM_COPY.resultClaimedByOther);
    expect(claimResultDetail({ ...r, status: 'REVIEW', expectedCreditAt: null }, fmt, now)).toBe(MARKETPLACE_CLAIM_COPY.resultReview);
    expect(claimResultDetail({ ...r, status: 'REVIEW', expectedCreditAt: null, message: 'lượt thử', test: true }, fmt, now)).toBe('lượt thử');
    expect(claimResultDetail({ ...r, status: 'CLAIMED', expectedCreditAt: '2026-11-20T00:00:00Z' }, fmt, now)).toBe('Đã cộng rồi');
    expect(claimResultDetail({ ...r, status: 'CLAIMED', expectedCreditAt: '2026-12-01T00:00:00Z' }, fmt, now)).toBe('Dự kiến cộng từ 2026-12-01');
    expect(claimResultDetail({ ...r, status: 'CLAIMED', expectedCreditAt: null }, fmt, now)).toBe(MARKETPLACE_CLAIM_COPY.resultAfterDelivery);
    expect(isPastMilestone({ status: 'REVIEW', expectedCreditAt: '2026-11-20T00:00:00Z' }, now)).toBe(false);
  });
});

describe('đơn chờ sàn gửi tiền hàng: khách biết bao giờ có điểm', () => {
  const fmt = (iso: string) => iso.slice(0, 10);
  const now = Date.parse('2026-12-28T00:00:00Z');
  const row = { state: 'REVIEW' as const, creditedAt: null, goodsPending: true as const };
  const r = { status: 'REVIEW' as const, claimId: 'c', channel: 'Lazada', maskedCode: 'LZ***789', points: null, message: 'm', goodsPending: true as const };
  const lead = 'Tubu chưa tính được điểm của đơn này. Khi có đủ thông tin, Tubu tính lại, bạn không cần quét lại.';

  it('danh sách: nhãn riêng, ngày dự kiến; mốc đã qua hoặc chưa giao thì nói tự tính, không hứa tự cộng', () => {
    expect(claimStateView({ ...row, expectedCreditAt: null })).toEqual({ label: 'Chờ tính điểm', tone: 'info' });
    expect(claimDetail({ ...row, expectedCreditAt: '2027-01-06T00:00:00Z' }, fmt, now)).toBe('Dự kiến 2027-01-06');
    expect(claimDetail({ ...row, expectedCreditAt: '2026-12-14T00:00:00Z' }, fmt, now)).toBe('Tự tính khi có tiền hàng');
    expect(claimDetail({ ...row, expectedCreditAt: null }, fmt, now)).toBe('Tự tính khi có tiền hàng');
  });
  it('thẻ kết quả: nói lý do, không cần quét lại, và mốc có điểm', () => {
    expect(claimResultDetail({ ...r, expectedCreditAt: '2027-01-06T00:00:00Z' }, fmt, now)).toBe(`${lead} Sớm nhất có điểm từ 2027-01-06.`);
    expect(claimResultDetail({ ...r, expectedCreditAt: '2026-12-14T00:00:00Z' }, fmt, now)).toBe(`${lead} Đơn hợp lệ được cộng điểm sau khi tính xong.`);
    expect(claimResultDetail({ ...r, expectedCreditAt: null }, fmt, now)).toBe(`${lead} ${MARKETPLACE_CLAIM_COPY.resultAfterDelivery}`);
  });
});

describe('retryDoneView (W59, nhập 4 số từ lịch sử)', () => {
  const base = { claimId: 'c1', channel: 'shopee', maskedCode: 'SPX***001', message: 'ok' };
  const fmt = (iso: string) => iso.slice(0, 10);
  it('đã nhận: có dòng "Đã ghi nhận", dòng phụ là số điểm chờ cộng', () => {
    expect(retryDoneView({ ...base, status: 'CLAIMED', points: 700, expectedCreditAt: null }, fmt)).toEqual({
      recorded: true,
      detail: MARKETPLACE_CLAIM_COPY.resultPoints(700),
    });
  });
  it('máy chủ đưa vào kiểm tra: vẫn ghi nhận nhưng báo đang kiểm tra, không hứa điểm', () => {
    expect(retryDoneView({ ...base, status: 'REVIEW', points: 9000, expectedCreditAt: null }, fmt)).toEqual({
      recorded: true,
      detail: MARKETPLACE_CLAIM_COPY.resultReview,
    });
  });
  it('mã đã có người khác tích: không có dòng "Đã ghi nhận"', () => {
    expect(retryDoneView({ ...base, status: 'CLAIMED_BY_OTHER', points: null, expectedCreditAt: null }, fmt)).toEqual({
      recorded: false,
      detail: MARKETPLACE_CLAIM_COPY.resultClaimedByOther,
    });
  });
});

describe('chữ khách đọc không dùng viết tắt nội bộ (R53)', () => {
  it('không còn "CSKH" trong chữ gửi khách, gọi thẳng "Tubu Tree"', () => {
    const all = JSON.stringify(MARKETPLACE_CLAIM_COPY) + JSON.stringify(MARKETPLACE_CLAIM_WEB_COPY) + JSON.stringify(PHONE_CONFIRM_COPY);
    expect(all).not.toContain('CSKH');
    expect(PHONE_CONFIRM_COPY.support).toBe('Nhắn Tubu Tree');
  });
});
