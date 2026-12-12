import { describe, expect, it } from 'vitest';
import { MARKETPLACE_CLAIM_WEB_COPY as WEB } from './marketplace-claim-copy';
import { PHONE_FULL_COPY, PHOTO_CLAIM_COPY } from './marketplace-photo-claim-copy';

/** Soát chữ R49 + R52 (12/12): chữ khách thấy không có từ nội bộ, không hứa cộng điểm khi còn chờ nhân viên kiểm. */
const INTERNAL = /\b(OA|claim|Pancake|REVIEW)\b/;
const texts = (o: Record<string, unknown>): string[] =>
  Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : typeof v === 'function' ? [String((v as (...a: unknown[]) => unknown)('Shopee', 2))] : []));

describe('soát chữ quét mã khách chưa đăng nhập (R49) và ảnh đơn (R52)', () => {
  it('không chữ nội bộ trong chữ khách thấy', () => {
    for (const t of [...texts(WEB), ...texts(PHOTO_CLAIM_COPY), ...texts(PHONE_FULL_COPY)]) expect(t).not.toMatch(INTERNAL);
  });
  it('nút quan tâm gọi đúng tên "Zalo Tubu Tree"', () => {
    expect(WEB.guestFollowOa).toBe('Quan tâm Zalo Tubu Tree để nhận tin');
    expect(WEB.guestFollowOaHint).toBe('Tubu Tree sẽ báo kết quả đơn này qua Zalo khi bạn quan tâm.');
  });
  it('câu chưa ghi nhận nói rõ chủ ngữ và số người nhận', () => {
    expect(WEB.guestLater).toBe('Tubu Tree chưa ghi nhận đơn này. Khi có phiếu giao hàng, bạn quét lại mã và nhập số điện thoại người nhận nhé.');
    expect(WEB.guestNotChecked).not.toContain('đối chiếu');
  });
  it('bước ảnh không hứa cộng điểm vô điều kiện, nói trần 3 ảnh', () => {
    expect(PHOTO_CLAIM_COPY.intro).toContain('đơn đủ điều kiện sẽ được cộng điểm');
    expect(PHOTO_CLAIM_COPY.photosHint).toBe('cần ít nhất 1 ảnh (tối đa 3)');
  });
});
